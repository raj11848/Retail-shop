"""Reports, each available as JSON or CSV (?format=csv). Read-only."""
import csv
import io
from datetime import date, timedelta
from typing import Callable, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response

from .. import config
from ..common import business_date
from ..db import rows
from ..deps import ADMIN, MANAGER, Ctx, roles

router = APIRouter()


def _range(ctx: Ctx, frm: Optional[date], to: Optional[date]):
    to = to or business_date(ctx.conn, ctx.outlet_id)
    return frm or to, to


def daily_sales(ctx: Ctx, frm: date, to: date) -> List[dict]:
    return rows(
        ctx.conn,
        "SELECT s.business_date, COUNT(*) AS bills, SUM(s.subtotal) AS gross, SUM(s.discount_total) AS discounts, "
        "SUM(s.tax_total) AS tax, SUM(s.grand_total) AS total, ROUND(AVG(s.grand_total), 2) AS avg_bill, "
        "COALESCE((SELECT SUM(r.total) FROM sale_return r WHERE r.outlet_id = s.outlet_id "
        "  AND r.business_date = s.business_date), 0) AS refunds "
        "FROM sale s WHERE s.outlet_id = :o AND s.status = 'COMPLETED' AND s.business_date BETWEEN :f AND :t "
        "GROUP BY s.outlet_id, s.business_date ORDER BY s.business_date DESC",
        o=ctx.outlet_id, f=frm, t=to,
    )


def sales_by_payment(ctx: Ctx, frm: date, to: date) -> List[dict]:
    return rows(
        ctx.conn,
        "SELECT p.method, COUNT(DISTINCT s.sale_id) AS bills, SUM(p.amount) AS amount FROM sale s "
        "JOIN payment p ON p.sale_id = s.sale_id WHERE s.outlet_id = :o AND s.business_date BETWEEN :f AND :t "
        "AND s.status = 'COMPLETED' GROUP BY p.method ORDER BY amount DESC",
        o=ctx.outlet_id, f=frm, t=to,
    )


def sales_by_category(ctx: Ctx, frm: date, to: date) -> List[dict]:
    return rows(
        ctx.conn,
        "SELECT COALESCE(c.name, 'Uncategorised') AS category, SUM(si.qty) AS units, "
        "SUM(si.line_total - si.tax_amount) AS net_sales FROM sale_item si JOIN sale s USING (sale_id) "
        "JOIN product p USING (product_id) LEFT JOIN category c USING (category_id) "
        "WHERE s.outlet_id = :o AND s.status = 'COMPLETED' AND s.business_date BETWEEN :f AND :t "
        "GROUP BY 1 ORDER BY net_sales DESC",
        o=ctx.outlet_id, f=frm, t=to,
    )


def sales_by_cashier(ctx: Ctx, frm: date, to: date) -> List[dict]:
    return rows(
        ctx.conn,
        "SELECT u.username AS cashier, u.name, COUNT(*) AS bills, SUM(s.grand_total) AS total, "
        "SUM(s.discount_total) AS discounts FROM sale s JOIN app_user u ON u.user_id = s.created_by "
        "WHERE s.outlet_id = :o AND s.status = 'COMPLETED' AND s.business_date BETWEEN :f AND :t "
        "GROUP BY u.username, u.name ORDER BY total DESC",
        o=ctx.outlet_id, f=frm, t=to,
    )


def sales_by_hour(ctx: Ctx, frm: date, to: date) -> List[dict]:
    return rows(
        ctx.conn,
        "SELECT EXTRACT(HOUR FROM s.created_at AT TIME ZONE o.timezone)::int AS hour, COUNT(*) AS bills, "
        "SUM(s.grand_total) AS total FROM sale s JOIN outlet o USING (outlet_id) "
        "WHERE s.outlet_id = :o AND s.status = 'COMPLETED' AND s.business_date BETWEEN :f AND :t "
        "GROUP BY 1 ORDER BY 1",
        o=ctx.outlet_id, f=frm, t=to,
    )


def top_products(ctx: Ctx, frm: date, to: date) -> List[dict]:
    """Gross margin uses unit_cost stored at sale time (open question in the doc, answered 'yes')."""
    return rows(
        ctx.conn,
        "SELECT p.sku, p.name, SUM(si.qty) AS units, SUM(si.line_total - si.tax_amount) AS net_sales, "
        "SUM(si.line_total - si.tax_amount - si.qty * si.unit_cost) AS gross_margin "
        "FROM sale_item si JOIN sale s ON s.sale_id = si.sale_id JOIN product p ON p.product_id = si.product_id "
        "WHERE s.outlet_id = :o AND s.status = 'COMPLETED' AND s.business_date BETWEEN :f AND :t "
        "GROUP BY p.sku, p.name ORDER BY gross_margin DESC LIMIT 20",
        o=ctx.outlet_id, f=frm, t=to,
    )


def top_customers(ctx: Ctx, frm: date, to: date) -> List[dict]:
    return rows(
        ctx.conn,
        "SELECT c.customer_id, c.name, c.phone, COUNT(*) AS bills, SUM(s.grand_total) AS spend, c.loyalty_points "
        "FROM sale s JOIN customer c USING (customer_id) WHERE s.outlet_id = :o AND s.status = 'COMPLETED' "
        "AND s.business_date BETWEEN :f AND :t AND c.erased_at IS NULL "
        "GROUP BY c.customer_id ORDER BY spend DESC LIMIT 20",
        o=ctx.outlet_id, f=frm, t=to,
    )


def low_stock(ctx: Ctx, frm: date, to: date) -> List[dict]:
    return rows(
        ctx.conn,
        "SELECT pr.sku, pr.name, i.qty_on_hand, i.reorder_level, i.reorder_qty FROM inventory i "
        "JOIN product pr ON pr.product_id = i.product_id WHERE i.outlet_id = :o AND pr.is_active "
        "AND i.qty_on_hand <= i.reorder_level ORDER BY i.qty_on_hand - i.reorder_level",
        o=ctx.outlet_id,
    )


def stock_valuation(ctx: Ctx, frm: date, to: date) -> List[dict]:
    return rows(
        ctx.conn,
        "SELECT COALESCE(c.name, 'Uncategorised') AS category, COUNT(*) AS skus, SUM(i.qty_on_hand) AS units, "
        "SUM(i.qty_on_hand * p.cost_price) AS cost_value, SUM(i.qty_on_hand * p.selling_price) AS retail_value "
        "FROM inventory i JOIN product p USING (product_id) LEFT JOIN category c USING (category_id) "
        "WHERE i.outlet_id = :o AND p.is_active GROUP BY 1 ORDER BY cost_value DESC",
        o=ctx.outlet_id,
    )


def dead_stock(ctx: Ctx, frm: date, to: date) -> List[dict]:
    return rows(
        ctx.conn,
        "SELECT p.sku, p.name, i.qty_on_hand, i.qty_on_hand * p.cost_price AS cost_value, "
        "(SELECT MAX(s.business_date) FROM sale_item si JOIN sale s USING (sale_id) "
        "  WHERE si.product_id = p.product_id AND s.outlet_id = :o AND s.status = 'COMPLETED') AS last_sold "
        "FROM inventory i JOIN product p USING (product_id) WHERE i.outlet_id = :o AND i.qty_on_hand > 0 "
        "AND p.is_active AND NOT EXISTS (SELECT 1 FROM sale_item si JOIN sale s USING (sale_id) "
        "  WHERE si.product_id = p.product_id AND s.outlet_id = :o AND s.status = 'COMPLETED' AND s.business_date >= :since) "
        "ORDER BY cost_value DESC",
        o=ctx.outlet_id, since=to - timedelta(days=config.DEAD_STOCK_DAYS),
    )


def stock_movements(ctx: Ctx, frm: date, to: date) -> List[dict]:
    return rows(
        ctx.conn,
        "SELECT m.business_date, m.movement_type, p.sku, p.name, m.qty_change, m.ref_type, m.ref_id, u.username "
        "FROM stock_movement m JOIN product p USING (product_id) JOIN app_user u ON u.user_id = m.created_by "
        "WHERE m.outlet_id = :o AND m.business_date BETWEEN :f AND :t ORDER BY m.movement_id DESC LIMIT 5000",
        o=ctx.outlet_id, f=frm, t=to,
    )


def reconciliation(ctx: Ctx, frm: date, to: date) -> List[dict]:
    """inventory.qty_on_hand must equal SUM(stock_movement.qty_change). Any row here is an alert."""
    return rows(
        ctx.conn,
        "SELECT p.sku, p.name, i.qty_on_hand, COALESCE(m.ledger, 0) AS ledger_qty, "
        "i.qty_on_hand - COALESCE(m.ledger, 0) AS difference FROM inventory i JOIN product p USING (product_id) "
        "LEFT JOIN (SELECT product_id, SUM(qty_change) AS ledger FROM stock_movement WHERE outlet_id = :o "
        "  GROUP BY product_id) m USING (product_id) "
        "WHERE i.outlet_id = :o AND i.qty_on_hand <> COALESCE(m.ledger, 0) ORDER BY p.sku",
        o=ctx.outlet_id,
    )


def exceptions(ctx: Ctx, frm: date, to: date) -> List[dict]:
    """Daily exception report: discount overrides, voids, returns, cash variances, big adjustments."""
    return rows(
        ctx.conn,
        "SELECT a.created_at, a.action, a.entity, a.entity_id, u.username, a.new_value FROM audit_log a "
        "LEFT JOIN app_user u USING (user_id) "
        "WHERE a.action IN ('DISCOUNT_OVERRIDE','VOID_HELD','RETURN','CASH_VARIANCE','STOCK_ADJUSTMENT','PRICE_CHANGE') "
        "AND (u.outlet_id = :o OR u.outlet_id IS NULL) AND a.created_at::date BETWEEN :f AND :t "
        "ORDER BY a.audit_id DESC LIMIT 1000",
        o=ctx.outlet_id, f=frm, t=to,
    )


REPORTS: Dict[str, Callable[[Ctx, date, date], List[dict]]] = {
    "daily-sales": daily_sales,
    "sales-by-payment": sales_by_payment,
    "sales-by-category": sales_by_category,
    "sales-by-cashier": sales_by_cashier,
    "sales-by-hour": sales_by_hour,
    "top-products": top_products,
    "top-customers": top_customers,
    "low-stock": low_stock,
    "stock-valuation": stock_valuation,
    "dead-stock": dead_stock,
    "stock-movements": stock_movements,
    "reconciliation": reconciliation,
    "exceptions": exceptions,
}


@router.get("/reports", tags=["reports"])
def list_reports(ctx: Ctx = Depends(roles(MANAGER, ADMIN))):
    return sorted(REPORTS)


@router.get("/reports/{name}", tags=["reports"])
def run_report(name: str, frm: Optional[date] = None, to: Optional[date] = None, format: str = "json",
               ctx: Ctx = Depends(roles(MANAGER, ADMIN))):
    fn = REPORTS.get(name)
    if fn is None:
        raise HTTPException(404, "Unknown report")
    f, t = _range(ctx, frm, to)
    if f > t:
        raise HTTPException(400, "'from' is after 'to'")
    data = fn(ctx, f, t)
    if format != "csv":
        return {"report": name, "from": f, "to": t, "rows": data}
    buf = io.StringIO()
    if data:
        w = csv.DictWriter(buf, fieldnames=list(data[0].keys()))
        w.writeheader()
        w.writerows(data)
    return Response(buf.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="{name}_{f}_{t}.csv"'})
