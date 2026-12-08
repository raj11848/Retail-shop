"""Bill history: every bill rung up at the tills, with shift and day summaries.

Managers and admins see every bill at the outlet; a cashier sees only their own bills and shifts.
"""
from datetime import date
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException

from ..common import business_date
from ..db import one, rows
from ..deps import ADMIN, CASHIER, MANAGER, Ctx, roles

router = APIRouter()
TILL_ROLES = (CASHIER, MANAGER, ADMIN)

# One WHERE clause shared by the list and its summary, so the totals always match the rows.
BILL_FILTER = (
    "s.outlet_id = :o AND s.status = 'COMPLETED' AND s.business_date BETWEEN :f AND :t "
    "AND (CAST(:sh AS BIGINT) IS NULL OR s.shift_id = :sh) "
    "AND (CAST(:u AS BIGINT) IS NULL OR s.created_by = :u) "
    "AND (CAST(:bill AS BIGINT) IS NULL OR s.bill_no = :bill) "
    "AND (CAST(:pm AS TEXT) IS NULL OR EXISTS (SELECT 1 FROM payment px WHERE px.sale_id = s.sale_id AND px.method = :pm))"
)


def _params(ctx: Ctx, frm, to, shift_id, cashier_id, bill_no, method):
    to = to or business_date(ctx.conn, ctx.outlet_id)
    frm = frm or to
    if frm > to:
        raise HTTPException(400, "'from' is after 'to'")
    if (to - frm).days > 366:
        raise HTTPException(400, "Choose a range of a year or less")
    if ctx.role == CASHIER:
        cashier_id = ctx.user_id  # cashiers only see their own bills
    return {"o": ctx.outlet_id, "f": frm, "t": to, "sh": shift_id, "u": cashier_id, "bill": bill_no,
            "pm": method.upper() if method else None}


@router.get("/bills", tags=["bills"])
def list_bills(
    frm: Optional[date] = None, to: Optional[date] = None, shift_id: Optional[int] = None,
    cashier_id: Optional[int] = None, bill_no: Optional[int] = None, method: Optional[str] = None,
    limit: int = 50, offset: int = 0, ctx: Ctx = Depends(roles(*TILL_ROLES)),
):
    p = _params(ctx, frm, to, shift_id, cashier_id, bill_no, method)
    bills = rows(
        ctx.conn,
        "SELECT s.sale_id, s.bill_no, o.code AS outlet_code, s.business_date, s.created_at, s.shift_id, "
        "u.user_id AS cashier_id, u.name AS cashier, c.name AS customer, s.subtotal, s.discount_total, s.tax_total, "
        "s.grand_total, s.approved_by IS NOT NULL AS overridden, "
        "(SELECT COUNT(*) FROM sale_item si WHERE si.sale_id = s.sale_id) AS lines, "
        "(SELECT SUM(si.qty) FROM sale_item si WHERE si.sale_id = s.sale_id) AS units, "
        "(SELECT string_agg(DISTINCT p.method, ',') FROM payment p WHERE p.sale_id = s.sale_id) AS methods, "
        "COALESCE((SELECT SUM(r.total) FROM sale_return r WHERE r.original_sale_id = s.sale_id), 0) AS refunded "
        "FROM sale s JOIN outlet o USING (outlet_id) JOIN app_user u ON u.user_id = s.created_by "
        "LEFT JOIN customer c ON c.customer_id = s.customer_id "
        f"WHERE {BILL_FILTER} ORDER BY s.created_at DESC, s.sale_id DESC LIMIT :l OFFSET :off",
        **p, l=max(1, min(limit, 500)), off=max(0, offset),
    )
    summary = one(
        ctx.conn,
        "SELECT COUNT(*) AS bills, COALESCE(SUM(s.subtotal), 0) AS gross, COALESCE(SUM(s.discount_total), 0) AS discounts, "
        "COALESCE(SUM(s.tax_total), 0) AS tax, COALESCE(SUM(s.grand_total), 0) AS total, "
        "COUNT(DISTINCT s.customer_id) AS customers, MIN(s.created_at) AS first_bill, MAX(s.created_at) AS last_bill "
        f"FROM sale s WHERE {BILL_FILTER}", **p,
    )
    summary["avg_bill"] = (summary["total"] / summary["bills"]).quantize(Decimal("0.01")) if summary["bills"] else Decimal(0)
    summary["by_method"] = rows(
        ctx.conn,
        "SELECT p.method, COUNT(DISTINCT p.sale_id) AS bills, SUM(p.amount) AS amount FROM payment p "
        f"JOIN sale s ON s.sale_id = p.sale_id WHERE {BILL_FILTER} GROUP BY p.method ORDER BY amount DESC", **p,
    )
    summary["refunds"] = one(
        ctx.conn,
        "SELECT COUNT(*) AS returns, COALESCE(SUM(r.total), 0) AS amount FROM sale_return r "
        "WHERE r.outlet_id = :o AND r.business_date BETWEEN :f AND :t "
        "AND (CAST(:sh AS BIGINT) IS NULL OR r.shift_id = :sh) AND (CAST(:u AS BIGINT) IS NULL OR r.created_by = :u)",
        **p,
    )
    summary["net"] = summary["total"] - summary["refunds"]["amount"]
    return {"from": p["f"], "to": p["t"], "bills": bills, "summary": summary, "limit": limit, "offset": offset}


@router.get("/bills/filters", tags=["bills"])
def bill_filters(frm: Optional[date] = None, to: Optional[date] = None, ctx: Ctx = Depends(roles(*TILL_ROLES))):
    """Shifts and cashiers that have activity in the range, for the filter dropdowns."""
    p = _params(ctx, frm, to, None, None, None, None)
    shifts = rows(
        ctx.conn,
        "SELECT sh.shift_id, u.name AS cashier, sh.opened_at, sh.closed_at FROM shift sh JOIN app_user u USING (user_id) "
        "WHERE sh.outlet_id = :o AND (CAST(:u AS BIGINT) IS NULL OR sh.user_id = :u) "
        "AND (EXISTS (SELECT 1 FROM sale s WHERE s.shift_id = sh.shift_id AND s.business_date BETWEEN :f AND :t) "
        "     OR CAST(sh.opened_at AT TIME ZONE (SELECT timezone FROM outlet WHERE outlet_id = :o) AS DATE) BETWEEN :f AND :t) "
        "ORDER BY sh.opened_at DESC LIMIT 500", **p,
    )
    cashiers = rows(
        ctx.conn,
        "SELECT DISTINCT u.user_id, u.name FROM sale s JOIN app_user u ON u.user_id = s.created_by "
        "WHERE s.outlet_id = :o AND s.status = 'COMPLETED' AND s.business_date BETWEEN :f AND :t "
        "AND (CAST(:u AS BIGINT) IS NULL OR u.user_id = :u) ORDER BY u.name", **p,
    )
    return {"shifts": shifts, "cashiers": cashiers}


@router.get("/bills/shifts", tags=["bills"])
def shift_summary(frm: Optional[date] = None, to: Optional[date] = None, cashier_id: Optional[int] = None,
                  shift_id: Optional[int] = None, ctx: Ctx = Depends(roles(*TILL_ROLES))):
    """One row per shift: bills, takings by payment method, refunds and the cash count."""
    p = _params(ctx, frm, to, shift_id, cashier_id, None, None)
    return rows(
        ctx.conn,
        "WITH sh AS ("
        "  SELECT sh.*, u.name AS cashier FROM shift sh JOIN app_user u USING (user_id) "
        "  WHERE sh.outlet_id = :o AND (CAST(:u AS BIGINT) IS NULL OR sh.user_id = :u) "
        "  AND (CAST(:sh AS BIGINT) IS NULL OR sh.shift_id = :sh) "
        "  AND CAST(sh.opened_at AT TIME ZONE (SELECT timezone FROM outlet WHERE outlet_id = :o) AS DATE) BETWEEN :f AND :t), "
        "pay AS (SELECT s.shift_id, p.method, SUM(p.amount) AS amount FROM payment p JOIN sale s USING (sale_id) "
        "  WHERE s.shift_id IN (SELECT shift_id FROM sh) AND s.status = 'COMPLETED' GROUP BY 1, 2) "
        "SELECT sh.shift_id, sh.cashier, sh.user_id AS cashier_id, sh.opened_at, sh.closed_at, sh.opening_float, "
        "  sh.expected_cash, sh.counted_cash, sh.counted_cash - sh.expected_cash AS variance, "
        "  (SELECT COUNT(*) FROM sale s WHERE s.shift_id = sh.shift_id AND s.status = 'COMPLETED') AS bills, "
        "  COALESCE((SELECT SUM(grand_total) FROM sale s WHERE s.shift_id = sh.shift_id AND s.status = 'COMPLETED'), 0) AS sales, "
        "  COALESCE((SELECT SUM(discount_total) FROM sale s WHERE s.shift_id = sh.shift_id AND s.status = 'COMPLETED'), 0) AS discounts, "
        "  COALESCE((SELECT amount FROM pay WHERE pay.shift_id = sh.shift_id AND method = 'CASH'), 0) AS cash, "
        "  COALESCE((SELECT amount FROM pay WHERE pay.shift_id = sh.shift_id AND method = 'CARD'), 0) AS card, "
        "  COALESCE((SELECT amount FROM pay WHERE pay.shift_id = sh.shift_id AND method = 'UPI'), 0) AS upi, "
        "  COALESCE((SELECT SUM(amount) FROM pay WHERE pay.shift_id = sh.shift_id AND method IN ('POINTS','CREDIT')), 0) AS other, "
        "  COALESCE((SELECT SUM(total) FROM sale_return r WHERE r.shift_id = sh.shift_id), 0) AS refunds, "
        "  COALESCE((SELECT SUM(total) FROM sale_return r WHERE r.shift_id = sh.shift_id AND r.refund_method = 'CASH'), 0) AS cash_refunds, "
        "  (SELECT COUNT(*) FROM sale s WHERE s.shift_id = sh.shift_id AND s.status = 'HELD') AS held "
        "FROM sh ORDER BY sh.opened_at DESC",
        **p,
    )


@router.get("/bills/days", tags=["bills"])
def day_summary(frm: Optional[date] = None, to: Optional[date] = None, cashier_id: Optional[int] = None,
                ctx: Ctx = Depends(roles(*TILL_ROLES))):
    """One row per business day: totals, payment split, refunds, shifts, and whether the day is closed."""
    p = _params(ctx, frm, to, None, cashier_id, None, None)
    return rows(
        ctx.conn,
        "WITH d AS (SELECT CAST(g AS DATE) AS day FROM generate_series(CAST(:f AS DATE), CAST(:t AS DATE), interval '1 day') g), "
        "s AS (SELECT * FROM sale WHERE outlet_id = :o AND status = 'COMPLETED' AND business_date BETWEEN :f AND :t "
        "  AND (CAST(:u AS BIGINT) IS NULL OR created_by = :u)), "
        "pay AS (SELECT s.business_date AS day, p.method, SUM(p.amount) AS amount FROM payment p JOIN s USING (sale_id) GROUP BY 1, 2), "
        "ret AS (SELECT business_date AS day, COUNT(*) AS n, SUM(total) AS amount FROM sale_return "
        "  WHERE outlet_id = :o AND business_date BETWEEN :f AND :t AND (CAST(:u AS BIGINT) IS NULL OR created_by = :u) GROUP BY 1) "
        "SELECT d.day AS business_date, "
        "  COUNT(s.sale_id) AS bills, COALESCE(SUM(s.subtotal), 0) AS gross, COALESCE(SUM(s.discount_total), 0) AS discounts, "
        "  COALESCE(SUM(s.tax_total), 0) AS tax, COALESCE(SUM(s.grand_total), 0) AS total, "
        "  COALESCE(MAX(ret.amount), 0) AS refunds, COALESCE(MAX(ret.n), 0) AS returns, "
        "  COALESCE(SUM(s.grand_total), 0) - COALESCE(MAX(ret.amount), 0) AS net, "
        "  COALESCE((SELECT amount FROM pay WHERE pay.day = d.day AND method = 'CASH'), 0) AS cash, "
        "  COALESCE((SELECT amount FROM pay WHERE pay.day = d.day AND method = 'CARD'), 0) AS card, "
        "  COALESCE((SELECT amount FROM pay WHERE pay.day = d.day AND method = 'UPI'), 0) AS upi, "
        "  COALESCE((SELECT SUM(amount) FROM pay WHERE pay.day = d.day AND method IN ('POINTS','CREDIT')), 0) AS other, "
        "  COUNT(DISTINCT s.shift_id) AS shifts, COUNT(DISTINCT s.created_by) AS cashiers, "
        "  (SELECT closed_at FROM day_close dc WHERE dc.outlet_id = :o AND dc.business_date = d.day) AS closed_at "
        "FROM d LEFT JOIN s ON s.business_date = d.day LEFT JOIN ret ON ret.day = d.day "
        "GROUP BY d.day ORDER BY d.day DESC",
        **p,
    )
