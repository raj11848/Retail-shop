"""Dashboard for store managers (their outlet) and admins (one outlet or all outlets)."""
from datetime import timedelta
from decimal import Decimal
from typing import List

from fastapi import APIRouter, Depends

from ..common import business_date
from ..db import one, rows, scalar
from ..deps import ADMIN, MANAGER, Ctx, roles

router = APIRouter()


def _outlets(ctx: Ctx, scope: str) -> List[int]:
    if ctx.role == ADMIN and scope == "all":
        return [r["outlet_id"] for r in rows(ctx.conn, "SELECT outlet_id FROM outlet WHERE is_active ORDER BY code")]
    return [ctx.outlet_id]


def _pct(now: Decimal, before: Decimal):
    if not before:
        return None
    return round(float((now - before) / before * 100), 1)


@router.get("/dashboard", tags=["dashboard"])
def dashboard(scope: str = "outlet", days: int = 14, ctx: Ctx = Depends(roles(MANAGER, ADMIN))):
    conn = ctx.conn
    outlets = _outlets(ctx, scope)
    anchor = outlets[0] if scope != "all" else scalar(conn, "SELECT MIN(outlet_id) FROM outlet WHERE is_active")
    today = business_date(conn, anchor)
    days = max(7, min(days, 90))
    start = today - timedelta(days=days - 1)
    p = {"o": outlets, "t": today, "y": today - timedelta(days=1), "w": today - timedelta(days=7),
         "m": today.replace(day=1), "s": start}

    def kpis(d, cutoff=None):
        """Totals for one business day; with a cutoff, only bills rung up before that local time of day."""
        k = one(conn,
                "SELECT COUNT(*) AS bills, COALESCE(SUM(s.grand_total), 0) AS sales, "
                "COALESCE(SUM(s.discount_total), 0) AS discounts FROM sale s JOIN outlet o USING (outlet_id) "
                "WHERE s.outlet_id = ANY(:o) AND s.status = 'COMPLETED' AND s.business_date = :d "
                "AND (CAST(:cut AS TIME) IS NULL OR CAST(s.created_at AT TIME ZONE o.timezone AS TIME) <= CAST(:cut AS TIME))",
                o=outlets, d=d, cut=cutoff)
        k["refunds"] = scalar(conn, "SELECT COALESCE(SUM(total), 0) FROM sale_return "
                                    "WHERE outlet_id = ANY(:o) AND business_date = :d", o=outlets, d=d)
        k["avg_bill"] = (k["sales"] / k["bills"]).quantize(Decimal("0.01")) if k["bills"] else Decimal("0")
        return k

    # Compare today with yesterday up to the same time of day, so a day in progress is not
    # measured against a full day.
    now_local = scalar(conn, "SELECT CAST(now() AT TIME ZONE timezone AS TIME) FROM outlet WHERE outlet_id = :a", a=anchor)
    t, y = kpis(today), kpis(p["y"], now_local)
    month_sales = scalar(conn, "SELECT COALESCE(SUM(grand_total), 0) FROM sale WHERE outlet_id = ANY(:o) "
                               "AND status = 'COMPLETED' AND business_date BETWEEN :m AND :t", **p)
    customers_today = scalar(conn, "SELECT COUNT(DISTINCT customer_id) FROM sale WHERE outlet_id = ANY(:o) "
                                   "AND status = 'COMPLETED' AND business_date = :t", **p)

    trend = rows(conn,
                 "SELECT d::date AS day, COALESCE(SUM(s.grand_total), 0) AS sales, COUNT(s.sale_id) AS bills "
                 "FROM generate_series(CAST(:s AS DATE), CAST(:t AS DATE), interval '1 day') d "
                 "LEFT JOIN sale s ON s.business_date = d::date AND s.outlet_id = ANY(:o) AND s.status = 'COMPLETED' "
                 "GROUP BY d ORDER BY d", **p)

    hourly = rows(conn,
                  "SELECT h AS hour, COALESCE(SUM(x.grand_total), 0) AS sales, COUNT(x.sale_id) AS bills "
                  "FROM generate_series(7, 22) h LEFT JOIN ("
                  "  SELECT s.sale_id, s.grand_total, EXTRACT(HOUR FROM s.created_at AT TIME ZONE o.timezone)::int AS hr "
                  "  FROM sale s JOIN outlet o USING (outlet_id) "
                  "  WHERE s.outlet_id = ANY(:o) AND s.status = 'COMPLETED' AND s.business_date = :t) x ON x.hr = h "
                  "GROUP BY h ORDER BY h", **p)

    payments = rows(conn,
                    "SELECT p.method, SUM(p.amount) AS amount FROM payment p JOIN sale s USING (sale_id) "
                    "WHERE s.outlet_id = ANY(:o) AND s.status = 'COMPLETED' AND s.business_date BETWEEN :w AND :t "
                    "GROUP BY p.method ORDER BY amount DESC", **p)

    categories = rows(conn,
                      "SELECT COALESCE(c.name, 'Uncategorised') AS category, SUM(si.line_total - si.tax_amount) AS sales "
                      "FROM sale_item si JOIN sale s USING (sale_id) JOIN product pr USING (product_id) "
                      "LEFT JOIN category c USING (category_id) WHERE s.outlet_id = ANY(:o) AND s.status = 'COMPLETED' "
                      "AND s.business_date BETWEEN :w AND :t GROUP BY 1 ORDER BY 2 DESC", **p)

    top_products = rows(conn,
                        "SELECT pr.name, pr.sku, SUM(si.qty) AS units, SUM(si.line_total - si.tax_amount) AS sales, "
                        "SUM(si.line_total - si.tax_amount - si.qty * si.unit_cost) AS margin "
                        "FROM sale_item si JOIN sale s USING (sale_id) JOIN product pr USING (product_id) "
                        "WHERE s.outlet_id = ANY(:o) AND s.status = 'COMPLETED' AND s.business_date BETWEEN :w AND :t "
                        "GROUP BY pr.name, pr.sku ORDER BY sales DESC LIMIT 6", **p)

    low_stock = rows(conn,
                     "SELECT pr.product_id, pr.name, pr.sku, o.code AS outlet, i.qty_on_hand, i.reorder_level "
                     "FROM inventory i JOIN product pr USING (product_id) JOIN outlet o USING (outlet_id) "
                     "WHERE i.outlet_id = ANY(:o) AND pr.is_active AND i.qty_on_hand <= i.reorder_level "
                     "AND i.reorder_level > 0 ORDER BY i.qty_on_hand / NULLIF(i.reorder_level, 0), pr.name LIMIT 8", **p)
    low_count = scalar(conn, "SELECT COUNT(*) FROM inventory i JOIN product pr USING (product_id) "
                             "WHERE i.outlet_id = ANY(:o) AND pr.is_active AND i.qty_on_hand <= i.reorder_level "
                             "AND i.reorder_level > 0", **p)
    stock_value = scalar(conn, "SELECT COALESCE(SUM(i.qty_on_hand * pr.cost_price), 0) FROM inventory i "
                               "JOIN product pr USING (product_id) WHERE i.outlet_id = ANY(:o)", **p)

    recent = rows(conn,
                  "SELECT s.sale_id, o.code AS outlet, s.bill_no, s.created_at, s.grand_total, u.name AS cashier, "
                  "c.name AS customer FROM sale s JOIN outlet o USING (outlet_id) JOIN app_user u ON u.user_id = s.created_by "
                  "LEFT JOIN customer c USING (customer_id) WHERE s.outlet_id = ANY(:o) AND s.status = 'COMPLETED' "
                  "ORDER BY s.sale_id DESC LIMIT 8", **p)

    open_shifts = rows(conn,
                       "SELECT sh.shift_id, u.name AS cashier, o.code AS outlet, sh.opened_at FROM shift sh "
                       "JOIN app_user u USING (user_id) JOIN outlet o ON o.outlet_id = sh.outlet_id "
                       "WHERE sh.outlet_id = ANY(:o) AND sh.closed_at IS NULL ORDER BY sh.opened_at", **p)
    held = scalar(conn, "SELECT COUNT(*) FROM sale WHERE outlet_id = ANY(:o) AND status = 'HELD'", **p)
    exceptions = scalar(conn,
                        "SELECT COUNT(*) FROM audit_log a JOIN app_user u USING (user_id) "
                        "WHERE a.action IN ('DISCOUNT_OVERRIDE','CASH_VARIANCE','STOCK_ADJUSTMENT','RETURN') "
                        "AND u.outlet_id = ANY(:o) AND a.created_at >= now() - interval '1 day'", **p)
    pending_pos = scalar(conn, "SELECT COUNT(*) FROM purchase_order WHERE outlet_id = ANY(:o) "
                               "AND status IN ('SENT','PARTIAL')", **p)

    by_outlet = []
    if ctx.role == ADMIN and scope == "all":
        by_outlet = rows(conn,
                         "SELECT o.code AS outlet, o.name, COALESCE(SUM(s.grand_total), 0) AS sales, COUNT(s.sale_id) AS bills "
                         "FROM outlet o LEFT JOIN sale s ON s.outlet_id = o.outlet_id AND s.status = 'COMPLETED' "
                         "AND s.business_date BETWEEN :w AND :t WHERE o.outlet_id = ANY(:o) "
                         "GROUP BY o.code, o.name ORDER BY sales DESC", **p)

    return {
        "scope": "all" if scope == "all" and ctx.role == ADMIN else "outlet",
        "business_date": today,
        "kpis": {
            "sales": t["sales"], "sales_change_pct": _pct(t["sales"], y["sales"]),
            "bills": t["bills"], "bills_change_pct": _pct(Decimal(t["bills"]), Decimal(y["bills"])),
            "avg_bill": t["avg_bill"], "avg_bill_change_pct": _pct(t["avg_bill"], y["avg_bill"]),
            "refunds": t["refunds"], "discounts": t["discounts"], "net": t["sales"] - t["refunds"],
            "month_sales": month_sales, "customers_today": customers_today,
            "stock_value": stock_value, "low_stock_count": low_count,
        },
        "trend": trend, "hourly": hourly, "payments": payments, "categories": categories,
        "top_products": top_products, "low_stock": low_stock, "recent_sales": recent,
        "attention": {"open_shifts": open_shifts, "held_bills": held, "exceptions_24h": exceptions,
                      "pending_pos": pending_pos},
        "by_outlet": by_outlet,
    }
