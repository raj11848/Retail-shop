"""Shifts, sales, returns and end-of-day close."""
import json
from datetime import date
from decimal import Decimal
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException

from ..common import audit, business_date, get_or_404
from ..db import execute, one, rows, scalar
from ..deps import ADMIN, CASHIER, MANAGER, Ctx, get_ctx, roles
from ..schemas import CheckoutIn, DayCloseIn, HoldIn, ReturnIn, ShiftCloseIn, ShiftOpenIn
from ..services import sales as svc

router = APIRouter()
TILL_ROLES = (CASHIER, MANAGER, ADMIN)


# ---------------------------------------------------------------- shifts
def _shift_cash(ctx: Ctx, shift_id: int) -> dict:
    """Expected cash = opening float + cash sales - cash refunds."""
    return one(
        ctx.conn,
        "SELECT sh.opening_float, "
        "COALESCE((SELECT SUM(p.amount) FROM payment p JOIN sale s USING (sale_id) "
        "  WHERE s.shift_id = sh.shift_id AND s.status = 'COMPLETED' AND p.method = 'CASH'), 0) AS cash_sales, "
        "COALESCE((SELECT SUM(r.total) FROM sale_return r WHERE r.shift_id = sh.shift_id "
        "  AND r.refund_method = 'CASH'), 0) AS cash_refunds, "
        "(SELECT COUNT(*) FROM sale s WHERE s.shift_id = sh.shift_id AND s.status = 'COMPLETED') AS bills, "
        "COALESCE((SELECT SUM(grand_total) FROM sale s WHERE s.shift_id = sh.shift_id AND s.status = 'COMPLETED'), 0) "
        "  AS sales_total "
        "FROM shift sh WHERE sh.shift_id = :id",
        id=shift_id,
    )


@router.get("/shifts/current", tags=["shifts"])
def current_shift(ctx: Ctx = Depends(get_ctx)):
    s = one(ctx.conn, "SELECT sh.*, o.code AS outlet_code FROM shift sh JOIN outlet o USING (outlet_id) "
                      "WHERE sh.user_id = :u AND sh.closed_at IS NULL", u=ctx.user_id)
    if s is None:
        return None
    c = _shift_cash(ctx, s["shift_id"])
    return {**s, **c, "expected_cash": c["opening_float"] + c["cash_sales"] - c["cash_refunds"]}


@router.post("/shifts", tags=["shifts"], status_code=201)
def open_shift(body: ShiftOpenIn, ctx: Ctx = Depends(roles(*TILL_ROLES))):
    if scalar(ctx.conn, "SELECT 1 FROM shift WHERE user_id = :u AND closed_at IS NULL", u=ctx.user_id):
        raise HTTPException(409, "You already have an open shift")
    sid = scalar(ctx.conn, "INSERT INTO shift (outlet_id, user_id, opening_float) VALUES (:o, :u, :f) "
                           "RETURNING shift_id", o=ctx.outlet_id, u=ctx.user_id, f=body.opening_float)
    return current_shift(ctx) | {"shift_id": sid}


@router.post("/shifts/{shift_id}/close", tags=["shifts"])
def close_shift(shift_id: int, body: ShiftCloseIn, ctx: Ctx = Depends(roles(*TILL_ROLES))):
    s = get_or_404(ctx.conn, "SELECT * FROM shift WHERE shift_id = :id FOR UPDATE", "Shift", id=shift_id)
    if s["closed_at"] is not None:
        raise HTTPException(409, "Shift already closed")
    if s["user_id"] != ctx.user_id and not (ctx.is_manager and s["outlet_id"] == ctx.outlet_id):
        raise HTTPException(403, "Only the cashier or a manager can close this shift")
    if scalar(ctx.conn, "SELECT 1 FROM sale WHERE shift_id = :id AND status = 'HELD'", id=shift_id):
        raise HTTPException(409, "Resume or void held bills before closing the shift")
    c = _shift_cash(ctx, shift_id)
    expected = c["opening_float"] + c["cash_sales"] - c["cash_refunds"]
    execute(ctx.conn, "UPDATE shift SET closed_at = now(), expected_cash = :e, counted_cash = :c WHERE shift_id = :id",
            e=expected, c=body.counted_cash, id=shift_id)
    variance = body.counted_cash - expected
    if variance != 0:
        audit(ctx.conn, ctx.user_id, "CASH_VARIANCE", "shift", shift_id,
              new={"expected": expected, "counted": body.counted_cash, "variance": variance})
    return {**c, "shift_id": shift_id, "expected_cash": expected, "counted_cash": body.counted_cash,
            "variance": variance}


@router.get("/shifts", tags=["shifts"])
def list_shifts(on: Optional[date] = None, ctx: Ctx = Depends(roles(MANAGER, ADMIN))):
    return rows(
        ctx.conn,
        "SELECT sh.*, u.username, u.name AS cashier, (sh.counted_cash - sh.expected_cash) AS variance "
        "FROM shift sh JOIN app_user u USING (user_id) WHERE sh.outlet_id = :o "
        "AND (CAST(:d AS DATE) IS NULL OR sh.opened_at::date = :d) ORDER BY sh.shift_id DESC LIMIT 200",
        o=ctx.outlet_id, d=on,
    )


# ---------------------------------------------------------------- sales
@router.post("/sales/quote", tags=["sales"])
def quote(body: HoldIn, ctx: Ctx = Depends(roles(*TILL_ROLES))):
    """Totals for a cart, priced by the server, without saving anything."""
    cart = svc.price_cart(ctx, body.lines, body.bill_discount_pct)
    cart["needs_override"] = cart["max_discount_pct"] > Decimal(ctx.user["discount_limit_pct"]) and not ctx.is_manager
    return cart


@router.post("/sales", tags=["sales"], status_code=201)
def checkout(body: CheckoutIn, idempotency_key: UUID = Header(...), ctx: Ctx = Depends(roles(*TILL_ROLES))):
    return svc.checkout(ctx, body, idempotency_key)


@router.post("/sales/hold", tags=["sales"], status_code=201)
def hold(body: HoldIn, ctx: Ctx = Depends(roles(*TILL_ROLES))):
    return svc.hold(ctx, body)


@router.get("/sales/held", tags=["sales"])
def held(ctx: Ctx = Depends(roles(*TILL_ROLES))):
    return rows(
        ctx.conn,
        "SELECT s.sale_id, s.created_at, s.grand_total, s.note, u.username, c.name AS customer_name, "
        "(SELECT COUNT(*) FROM sale_item si WHERE si.sale_id = s.sale_id) AS lines "
        "FROM sale s JOIN app_user u ON u.user_id = s.created_by LEFT JOIN customer c USING (customer_id) "
        "WHERE s.outlet_id = :o AND s.status = 'HELD' ORDER BY s.sale_id",
        o=ctx.outlet_id,
    )


@router.post("/sales/{sale_id}/resume", tags=["sales"])
def resume(sale_id: int, ctx: Ctx = Depends(roles(*TILL_ROLES))):
    return svc.resume_held(ctx, sale_id)


@router.post("/sales/{sale_id}/void", tags=["sales"])
def void(sale_id: int, ctx: Ctx = Depends(roles(*TILL_ROLES))):
    return svc.void_held(ctx, sale_id, "voided before payment")


@router.get("/sales", tags=["sales"])
def list_sales(on: Optional[date] = None, bill_no: Optional[int] = None, customer_phone: Optional[str] = None,
               ctx: Ctx = Depends(roles(*TILL_ROLES))):
    return rows(
        ctx.conn,
        "SELECT s.sale_id, s.bill_no, s.business_date, s.created_at, s.grand_total, s.status, u.username AS cashier, "
        "c.name AS customer_name, "
        "EXISTS (SELECT 1 FROM sale_return r WHERE r.original_sale_id = s.sale_id) AS has_returns "
        "FROM sale s JOIN app_user u ON u.user_id = s.created_by LEFT JOIN customer c USING (customer_id) "
        "WHERE s.outlet_id = :o AND s.status = 'COMPLETED' "
        "AND (CAST(:d AS DATE) IS NULL OR s.business_date = :d) "
        "AND (CAST(:b AS BIGINT) IS NULL OR s.bill_no = :b) "
        "AND (CAST(:ph AS TEXT) IS NULL OR c.phone = :ph) "
        "ORDER BY s.sale_id DESC LIMIT 300",
        o=ctx.outlet_id, d=on, b=bill_no, ph=customer_phone or None,
    )


@router.get("/sales/{sale_id}", tags=["sales"])
def get_sale(sale_id: int, ctx: Ctx = Depends(get_ctx)):
    return svc.sale_detail(ctx, sale_id)


# ---------------------------------------------------------------- returns
@router.post("/returns", tags=["sales"], status_code=201)
def create_return(body: ReturnIn, ctx: Ctx = Depends(roles(*TILL_ROLES))):
    return svc.create_return(ctx, body)


@router.get("/returns", tags=["sales"])
def list_returns(on: Optional[date] = None, ctx: Ctx = Depends(roles(*TILL_ROLES))):
    return rows(
        ctx.conn,
        "SELECT r.*, s.bill_no, u.username AS created_by_name, ap.username AS approved_by_name "
        "FROM sale_return r JOIN sale s ON s.sale_id = r.original_sale_id JOIN app_user u ON u.user_id = r.created_by "
        "LEFT JOIN app_user ap ON ap.user_id = r.approved_by "
        "WHERE r.outlet_id = :o AND (CAST(:d AS DATE) IS NULL OR r.business_date = :d) "
        "ORDER BY r.return_id DESC LIMIT 300",
        o=ctx.outlet_id, d=on,
    )


# ---------------------------------------------------------------- day close
def day_totals(ctx: Ctx, d: date) -> dict:
    o = ctx.outlet_id
    by_method = rows(
        ctx.conn,
        "SELECT p.method, SUM(p.amount) AS amount, COUNT(DISTINCT p.sale_id) AS bills FROM payment p "
        "JOIN sale s USING (sale_id) WHERE s.outlet_id = :o AND s.business_date = :d AND s.status = 'COMPLETED' "
        "GROUP BY p.method ORDER BY p.method", o=o, d=d)
    head = one(
        ctx.conn,
        "SELECT COUNT(*) AS bills, COALESCE(SUM(subtotal), 0) AS gross, COALESCE(SUM(discount_total), 0) AS discounts, "
        "COALESCE(SUM(tax_total), 0) AS tax, COALESCE(SUM(grand_total), 0) AS total FROM sale "
        "WHERE outlet_id = :o AND business_date = :d AND status = 'COMPLETED'", o=o, d=d)
    refunds = rows(
        ctx.conn,
        "SELECT refund_method AS method, SUM(total) AS amount, COUNT(*) AS returns FROM sale_return "
        "WHERE outlet_id = :o AND business_date = :d GROUP BY refund_method ORDER BY refund_method", o=o, d=d)
    by_category = rows(
        ctx.conn,
        "SELECT COALESCE(c.name, 'Uncategorised') AS category, SUM(si.line_total) AS amount, SUM(si.qty) AS units "
        "FROM sale_item si JOIN sale s USING (sale_id) JOIN product p USING (product_id) "
        "LEFT JOIN category c USING (category_id) WHERE s.outlet_id = :o AND s.business_date = :d "
        "AND s.status = 'COMPLETED' GROUP BY 1 ORDER BY 2 DESC", o=o, d=d)
    refund_total = sum((r["amount"] for r in refunds), Decimal("0"))
    return {"business_date": d, **head, "refunds": refund_total, "net": head["total"] - refund_total,
            "by_method": by_method, "refunds_by_method": refunds, "by_category": by_category}


@router.get("/day-close/preview", tags=["day close"])
def preview_close(on: Optional[date] = None, ctx: Ctx = Depends(roles(MANAGER, ADMIN))):
    d = on or business_date(ctx.conn, ctx.outlet_id)
    blockers = []
    open_shifts = rows(ctx.conn, "SELECT sh.shift_id, u.username FROM shift sh JOIN app_user u USING (user_id) "
                                 "WHERE sh.outlet_id = :o AND sh.closed_at IS NULL", o=ctx.outlet_id)
    if open_shifts:
        blockers.append("Open shifts: " + ", ".join(s["username"] for s in open_shifts))
    n_held = scalar(ctx.conn, "SELECT COUNT(*) FROM sale WHERE outlet_id = :o AND status = 'HELD'", o=ctx.outlet_id)
    if n_held:
        blockers.append(f"{n_held} held bill(s) to resume or void")
    closed = one(ctx.conn, "SELECT closed_at FROM day_close WHERE outlet_id = :o AND business_date = :d",
                 o=ctx.outlet_id, d=d)
    if closed:
        blockers.append(f"{d} is already closed")
    return {"blockers": blockers, "totals": day_totals(ctx, d)}


@router.post("/day-close", tags=["day close"], status_code=201)
def close_day(body: DayCloseIn, ctx: Ctx = Depends(roles(MANAGER, ADMIN))):
    # Lock the outlet row: no sale can take a bill number while the day is being closed.
    execute(ctx.conn, "SELECT 1 FROM outlet WHERE outlet_id = :o FOR UPDATE", o=ctx.outlet_id)
    d = body.business_date or business_date(ctx.conn, ctx.outlet_id)
    check = preview_close(d, ctx)
    if check["blockers"]:
        raise HTTPException(409, {"message": "Day cannot be closed yet", "blockers": check["blockers"]})
    totals = check["totals"]
    execute(ctx.conn, "INSERT INTO day_close (outlet_id, business_date, closed_by, totals) "
                      "VALUES (:o, :d, :u, CAST(:t AS JSONB))",
            o=ctx.outlet_id, d=d, u=ctx.user_id, t=json.dumps(totals, default=str))
    audit(ctx.conn, ctx.user_id, "DAY_CLOSE", "day_close", ctx.outlet_id, new={"business_date": str(d)})
    return totals


@router.get("/day-close", tags=["day close"])
def list_closes(ctx: Ctx = Depends(roles(MANAGER, ADMIN))):
    return rows(ctx.conn, "SELECT d.*, u.username AS closed_by_name FROM day_close d JOIN app_user u "
                          "ON u.user_id = d.closed_by WHERE d.outlet_id = :o ORDER BY business_date DESC LIMIT 90",
                o=ctx.outlet_id)
