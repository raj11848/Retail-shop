"""Inventory, stock adjustments and counts, transfers, purchase orders, goods receipts."""
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException

from .. import config
from ..common import add_stock, approval, audit, business_date, get_or_404, money, remove_stock_fefo
from ..db import execute, one, rows, scalar
from ..deps import ADMIN, CLERK, MANAGER, Ctx, get_ctx, roles
from ..schemas import AdjustmentIn, GoodsReceiptIn, InventoryPatch, POIn, TransferIn

router = APIRouter()
STOCK_ROLES = (MANAGER, CLERK, ADMIN)


# ---------------------------------------------------------------- inventory
@router.get("/inventory", tags=["inventory"])
def list_inventory(
    q: Optional[str] = None,
    category_id: Optional[int] = None,
    low_stock: bool = False,
    limit: int = 500,
    ctx: Ctx = Depends(roles(*STOCK_ROLES)),
):
    return rows(
        ctx.conn,
        "SELECT p.product_id, p.sku, p.barcode, p.name, c.name AS category, p.unit, p.cost_price, p.selling_price, "
        "i.qty_on_hand, i.reorder_level, i.reorder_qty, (i.qty_on_hand <= i.reorder_level) AS is_low, "
        "i.qty_on_hand * p.cost_price AS stock_value "
        "FROM inventory i JOIN product p USING (product_id) LEFT JOIN category c USING (category_id) "
        "WHERE i.outlet_id = :o AND p.is_active "
        "AND (NOT :low OR i.qty_on_hand <= i.reorder_level) "
        "AND (CAST(:cat AS BIGINT) IS NULL OR p.category_id = :cat) "
        "AND (CAST(:q AS TEXT) IS NULL OR p.name ILIKE '%' || :q || '%' OR p.sku ILIKE :q || '%' OR p.barcode = :q) "
        "ORDER BY " + ("i.qty_on_hand - i.reorder_level, " if low_stock else "") + "p.name LIMIT :l",
        o=ctx.outlet_id, low=low_stock, cat=category_id, q=q or None, l=min(limit, 5000),
    )


@router.patch("/inventory/{product_id}", tags=["inventory"])
def set_reorder(product_id: int, body: InventoryPatch, ctx: Ctx = Depends(roles(MANAGER, ADMIN))):
    data = body.model_dump(exclude_unset=True)
    old = get_or_404(ctx.conn, "SELECT reorder_level, reorder_qty FROM inventory WHERE outlet_id = :o AND product_id = :p",
                     "Inventory row", o=ctx.outlet_id, p=product_id)
    if data:
        sets = ", ".join(f"{c} = :{c}" for c in data)
        execute(ctx.conn, f"UPDATE inventory SET {sets} WHERE outlet_id = :o AND product_id = :p",
                o=ctx.outlet_id, p=product_id, **data)
        audit(ctx.conn, ctx.user_id, "REORDER_LEVEL", "inventory", product_id, old=old, new=data)
    return one(ctx.conn, "SELECT * FROM inventory WHERE outlet_id = :o AND product_id = :p", o=ctx.outlet_id, p=product_id)


@router.get("/inventory/{product_id}/movements", tags=["inventory"])
def movements(product_id: int, limit: int = 200, ctx: Ctx = Depends(roles(*STOCK_ROLES))):
    return rows(
        ctx.conn,
        "SELECT m.movement_id, m.created_at, m.business_date, m.movement_type, m.qty_change, m.ref_type, m.ref_id, "
        "m.unit_cost, b.batch_no, u.username, "
        "SUM(m.qty_change) OVER (ORDER BY m.movement_id) AS running_qty "
        "FROM stock_movement m JOIN app_user u ON u.user_id = m.created_by "
        "LEFT JOIN product_batch b USING (batch_id) "
        "WHERE m.outlet_id = :o AND m.product_id = :p ORDER BY m.movement_id DESC LIMIT :l",
        o=ctx.outlet_id, p=product_id, l=min(limit, 2000),
    )


@router.get("/inventory/{product_id}/batches", tags=["inventory"])
def batches(product_id: int, ctx: Ctx = Depends(get_ctx)):
    return rows(ctx.conn, "SELECT * FROM product_batch WHERE outlet_id = :o AND product_id = :p AND qty > 0 "
                          "ORDER BY expiry_date NULLS LAST", o=ctx.outlet_id, p=product_id)


# ---------------------------------------------------------------- adjustments and counts
@router.post("/stock-adjustments", tags=["inventory"], status_code=201)
def create_adjustment(body: AdjustmentIn, ctx: Ctx = Depends(roles(*STOCK_ROLES))):
    conn = ctx.conn
    ids = sorted({l.product_id for l in body.lines})
    # Lock the inventory rows first (product_id order) so the variance is computed on settled numbers.
    current = {
        r["product_id"]: r
        for r in rows(conn, "SELECT i.product_id, i.qty_on_hand, p.cost_price, p.is_batch_tracked, p.name "
                            "FROM inventory i JOIN product p USING (product_id) "
                            "WHERE i.outlet_id = :o AND i.product_id = ANY(:ids) ORDER BY i.product_id FOR UPDATE OF i",
                      o=ctx.outlet_id, ids=ids)
    }
    changes, big_variance = [], False
    for l in body.lines:
        cur = current.get(l.product_id)
        if cur is None:
            raise HTTPException(400, f"Unknown product {l.product_id}")
        if (l.counted_qty is None) == (l.qty_change is None):
            raise HTTPException(400, "Give either counted_qty (a count) or qty_change (an adjustment) per line")
        delta = (l.counted_qty - cur["qty_on_hand"]) if l.counted_qty is not None else l.qty_change
        if delta == 0:
            continue
        pct = abs(delta) / cur["qty_on_hand"] * 100 if cur["qty_on_hand"] else Decimal("100")
        if pct > config.COUNT_VARIANCE_PCT and abs(delta) > config.COUNT_VARIANCE_UNITS:
            big_variance = True
        changes.append((l, cur, delta))
    if not changes:
        return {"adjustment_id": None, "lines": 0, "message": "Counts match the system; nothing to adjust"}

    approved_by = approval(ctx, big_variance, body.override_pin)
    bdate = business_date(conn, ctx.outlet_id)
    adj_id = scalar(conn, "INSERT INTO stock_adjustment (outlet_id, reason, note, created_by, approved_by) "
                          "VALUES (:o, :r, :n, :u, :a) RETURNING adjustment_id",
                    o=ctx.outlet_id, r=body.reason, n=body.note, u=ctx.user_id, a=approved_by)
    mtype = "COUNT" if body.reason == "COUNT" else "ADJUSTMENT"
    for l, cur, delta in sorted(changes, key=lambda c: c[0].product_id):
        if delta < 0:
            remove_stock_fefo(conn, outlet_id=ctx.outlet_id, product_id=l.product_id, qty=-delta,
                              batch_tracked=cur["is_batch_tracked"], movement_type=mtype, ref_type="stock_adjustment",
                              ref_id=adj_id, user_id=ctx.user_id, bdate=bdate, unit_cost=cur["cost_price"])
        else:
            add_stock(conn, outlet_id=ctx.outlet_id, product_id=l.product_id, qty=delta, movement_type=mtype,
                      ref_type="stock_adjustment", ref_id=adj_id, user_id=ctx.user_id, bdate=bdate,
                      unit_cost=cur["cost_price"])
    audit(conn, ctx.user_id, "STOCK_ADJUSTMENT", "stock_adjustment", adj_id,
          new={"reason": body.reason, "lines": [{"product_id": l.product_id, "change": d} for l, _, d in changes],
               "approved_by": approved_by})
    return {"adjustment_id": adj_id, "lines": len(changes), "approved_by": approved_by,
            "changes": [{"product_id": l.product_id, "name": c["name"], "qty_change": d} for l, c, d in changes]}


@router.get("/stock-adjustments", tags=["inventory"])
def list_adjustments(ctx: Ctx = Depends(roles(*STOCK_ROLES))):
    return rows(
        ctx.conn,
        "SELECT a.*, u.username AS created_by_name, ap.username AS approved_by_name, "
        "(SELECT COUNT(*) FROM stock_movement m WHERE m.ref_type = 'stock_adjustment' AND m.ref_id = a.adjustment_id) "
        "AS lines FROM stock_adjustment a JOIN app_user u ON u.user_id = a.created_by "
        "LEFT JOIN app_user ap ON ap.user_id = a.approved_by WHERE a.outlet_id = :o "
        "ORDER BY a.adjustment_id DESC LIMIT 200",
        o=ctx.outlet_id,
    )


# ---------------------------------------------------------------- transfers
@router.get("/stock-transfers", tags=["inventory"])
def list_transfers(ctx: Ctx = Depends(roles(*STOCK_ROLES))):
    ts = rows(
        ctx.conn,
        "SELECT t.*, f.code AS from_code, d.code AS to_code FROM stock_transfer t "
        "JOIN outlet f ON f.outlet_id = t.from_outlet_id JOIN outlet d ON d.outlet_id = t.to_outlet_id "
        "WHERE :o IN (t.from_outlet_id, t.to_outlet_id) ORDER BY t.transfer_id DESC LIMIT 200",
        o=ctx.outlet_id,
    )
    for t in ts:
        t["items"] = rows(ctx.conn, "SELECT ti.product_id, p.sku, p.name, ti.qty FROM stock_transfer_item ti "
                                    "JOIN product p USING (product_id) WHERE ti.transfer_id = :t", t=t["transfer_id"])
    return ts


@router.post("/stock-transfers", tags=["inventory"], status_code=201)
def send_transfer(body: TransferIn, ctx: Ctx = Depends(roles(*STOCK_ROLES))):
    if body.to_outlet_id == ctx.outlet_id:
        raise HTTPException(400, "Choose a different outlet to send to")
    get_or_404(ctx.conn, "SELECT 1 AS x FROM outlet WHERE outlet_id = :o AND is_active", "Outlet", o=body.to_outlet_id)
    bdate = business_date(ctx.conn, ctx.outlet_id)
    tid = scalar(ctx.conn, "INSERT INTO stock_transfer (from_outlet_id, to_outlet_id, status, sent_by) "
                           "VALUES (:f, :t, 'SENT', :u) RETURNING transfer_id",
                 f=ctx.outlet_id, t=body.to_outlet_id, u=ctx.user_id)
    merged = {}
    for l in body.lines:
        merged[l.product_id] = merged.get(l.product_id, Decimal("0")) + l.qty
    for pid in sorted(merged):
        p = get_or_404(ctx.conn, "SELECT cost_price, is_batch_tracked FROM product WHERE product_id = :p", "Product", p=pid)
        execute(ctx.conn, "INSERT INTO stock_transfer_item (transfer_id, product_id, qty) VALUES (:t, :p, :q)",
                t=tid, p=pid, q=merged[pid])
        remove_stock_fefo(ctx.conn, outlet_id=ctx.outlet_id, product_id=pid, qty=merged[pid],
                          batch_tracked=p["is_batch_tracked"], movement_type="TRANSFER_OUT", ref_type="stock_transfer",
                          ref_id=tid, user_id=ctx.user_id, bdate=bdate, unit_cost=p["cost_price"])
    audit(ctx.conn, ctx.user_id, "TRANSFER_SEND", "stock_transfer", tid, new=body.model_dump())
    return {"transfer_id": tid}


@router.post("/stock-transfers/{transfer_id}/receive", tags=["inventory"])
def receive_transfer(transfer_id: int, ctx: Ctx = Depends(roles(*STOCK_ROLES))):
    t = get_or_404(ctx.conn, "SELECT * FROM stock_transfer WHERE transfer_id = :t FOR UPDATE", "Transfer", t=transfer_id)
    if t["to_outlet_id"] != ctx.outlet_id:
        raise HTTPException(403, "This transfer is addressed to another outlet")
    if t["status"] != "SENT":
        raise HTTPException(409, "Transfer already received")
    bdate = business_date(ctx.conn, ctx.outlet_id)
    for it in rows(ctx.conn, "SELECT ti.product_id, ti.qty, p.cost_price FROM stock_transfer_item ti "
                             "JOIN product p USING (product_id) WHERE transfer_id = :t ORDER BY product_id", t=transfer_id):
        add_stock(ctx.conn, outlet_id=ctx.outlet_id, product_id=it["product_id"], qty=it["qty"],
                  movement_type="TRANSFER_IN", ref_type="stock_transfer", ref_id=transfer_id, user_id=ctx.user_id,
                  bdate=bdate, unit_cost=it["cost_price"])
    execute(ctx.conn, "UPDATE stock_transfer SET status = 'RECEIVED', received_by = :u, received_at = now() "
                      "WHERE transfer_id = :t", u=ctx.user_id, t=transfer_id)
    return {"transfer_id": transfer_id, "status": "RECEIVED"}


# ---------------------------------------------------------------- purchase orders
@router.get("/purchase-orders", tags=["purchasing"])
def list_pos(status: Optional[str] = None, ctx: Ctx = Depends(roles(*STOCK_ROLES))):
    return rows(
        ctx.conn,
        "SELECT po.*, s.name AS supplier_name, u.username AS created_by_name FROM purchase_order po "
        "JOIN supplier s USING (supplier_id) JOIN app_user u ON u.user_id = po.created_by "
        "WHERE po.outlet_id = :o AND (CAST(:st AS TEXT) IS NULL OR po.status = :st) "
        "ORDER BY po.po_id DESC LIMIT 200",
        o=ctx.outlet_id, st=status,
    )


@router.get("/purchase-orders/{po_id}", tags=["purchasing"])
def get_po(po_id: int, ctx: Ctx = Depends(roles(*STOCK_ROLES))):
    po = get_or_404(ctx.conn, "SELECT po.*, s.name AS supplier_name FROM purchase_order po JOIN supplier s "
                              "USING (supplier_id) WHERE po_id = :id AND outlet_id = :o", "Purchase order",
                    id=po_id, o=ctx.outlet_id)
    po["items"] = rows(ctx.conn, "SELECT i.*, p.sku, p.name, p.barcode, p.is_batch_tracked FROM purchase_order_item i "
                                 "JOIN product p USING (product_id) WHERE po_id = :id ORDER BY p.name", id=po_id)
    return po


@router.post("/purchase-orders", tags=["purchasing"], status_code=201)
def create_po(body: POIn, ctx: Ctx = Depends(roles(*STOCK_ROLES))):
    get_or_404(ctx.conn, "SELECT 1 AS x FROM supplier WHERE supplier_id = :s AND is_active", "Supplier",
               s=body.supplier_id)
    total = sum((money(l.qty_ordered * l.unit_cost) for l in body.lines), Decimal("0"))
    po_id = scalar(ctx.conn, "INSERT INTO purchase_order (outlet_id, supplier_id, status, expected_at, total, created_by) "
                             "VALUES (:o, :s, :st, :e, :t, :u) RETURNING po_id",
                   o=ctx.outlet_id, s=body.supplier_id, st="SENT" if body.send else "DRAFT", e=body.expected_at,
                   t=total, u=ctx.user_id)
    seen = set()
    for l in body.lines:
        if l.product_id in seen:
            raise HTTPException(400, "Each product once per purchase order")
        seen.add(l.product_id)
        execute(ctx.conn, "INSERT INTO purchase_order_item (po_id, product_id, qty_ordered, unit_cost) "
                          "VALUES (:po, :p, :q, :c)", po=po_id, p=l.product_id, q=l.qty_ordered, c=l.unit_cost)
    return {"po_id": po_id, "total": total}


@router.post("/purchase-orders/{po_id}/send", tags=["purchasing"])
def send_po(po_id: int, ctx: Ctx = Depends(roles(*STOCK_ROLES))):
    res = execute(ctx.conn, "UPDATE purchase_order SET status = 'SENT' WHERE po_id = :id AND outlet_id = :o "
                            "AND status = 'DRAFT'", id=po_id, o=ctx.outlet_id)
    if res.rowcount != 1:
        raise HTTPException(409, "Only a draft order can be sent")
    return {"po_id": po_id, "status": "SENT"}


@router.post("/purchase-orders/suggest", tags=["purchasing"])
def suggest_po(supplier_id: Optional[int] = None, ctx: Ctx = Depends(roles(*STOCK_ROLES))):
    """Lines for a new PO from every low-stock item: reorder_qty at the current cost."""
    return rows(
        ctx.conn,
        "SELECT p.product_id, p.sku, p.name, i.qty_on_hand, i.reorder_level, "
        "GREATEST(i.reorder_qty, i.reorder_level - i.qty_on_hand) AS qty_ordered, p.cost_price AS unit_cost "
        "FROM inventory i JOIN product p USING (product_id) "
        "WHERE i.outlet_id = :o AND p.is_active AND i.qty_on_hand <= i.reorder_level AND i.reorder_level > 0 "
        "ORDER BY p.name",
        o=ctx.outlet_id,
    )


# ---------------------------------------------------------------- goods receipts
@router.get("/goods-receipts", tags=["purchasing"])
def list_grns(ctx: Ctx = Depends(roles(*STOCK_ROLES))):
    return rows(
        ctx.conn,
        "SELECT g.*, s.name AS supplier_name, u.username AS received_by_name, "
        "(SELECT SUM(qty * unit_cost) FROM goods_receipt_item gi WHERE gi.grn_id = g.grn_id) AS value "
        "FROM goods_receipt g JOIN supplier s USING (supplier_id) JOIN app_user u ON u.user_id = g.received_by "
        "WHERE g.outlet_id = :o ORDER BY g.grn_id DESC LIMIT 200",
        o=ctx.outlet_id,
    )


@router.post("/goods-receipts", tags=["purchasing"], status_code=201)
def receive_goods(body: GoodsReceiptIn, ctx: Ctx = Depends(roles(*STOCK_ROLES))):
    conn = ctx.conn
    po = None
    if body.po_id is not None:
        po = get_or_404(conn, "SELECT * FROM purchase_order WHERE po_id = :id AND outlet_id = :o FOR UPDATE",
                        "Purchase order", id=body.po_id, o=ctx.outlet_id)
        if po["status"] not in ("SENT", "PARTIAL"):
            raise HTTPException(409, f"Purchase order is {po['status']}; only sent orders can be received")
    supplier_id = po["supplier_id"] if po else body.supplier_id
    if supplier_id is None:
        raise HTTPException(400, "Choose a supplier (or receive against a purchase order)")
    bdate = business_date(conn, ctx.outlet_id)
    grn_id = scalar(conn, "INSERT INTO goods_receipt (po_id, outlet_id, supplier_id, supplier_invoice_no, received_by) "
                          "VALUES (:po, :o, :s, :inv, :u) RETURNING grn_id",
                    po=body.po_id, o=ctx.outlet_id, s=supplier_id, inv=body.supplier_invoice_no, u=ctx.user_id)

    for l in sorted(body.lines, key=lambda x: x.product_id):
        p = one(conn, "SELECT product_id, cost_price, is_batch_tracked FROM product WHERE product_id = :p FOR UPDATE",
                p=l.product_id)
        if p is None:
            raise HTTPException(400, f"Unknown product {l.product_id}")
        batch_id = None
        if p["is_batch_tracked"]:
            if not l.batch_no:
                raise HTTPException(400, f"Product {l.product_id} is batch tracked: enter a batch number")
            batch_id = scalar(
                conn,
                "INSERT INTO product_batch (product_id, outlet_id, batch_no, expiry_date) VALUES (:p, :o, :b, :e) "
                "ON CONFLICT (outlet_id, product_id, batch_no) DO UPDATE SET expiry_date = "
                "COALESCE(EXCLUDED.expiry_date, product_batch.expiry_date) RETURNING batch_id",
                p=l.product_id, o=ctx.outlet_id, b=l.batch_no, e=l.expiry_date,
            )
        # Weighted average cost across all outlets' stock on hand, before this receipt.
        on_hand = scalar(conn, "SELECT COALESCE(SUM(GREATEST(qty_on_hand, 0)), 0) FROM inventory WHERE product_id = :p",
                         p=l.product_id)
        new_cost = money((on_hand * p["cost_price"] + l.qty * l.unit_cost) / (on_hand + l.qty))
        execute(conn, "UPDATE product SET cost_price = :c WHERE product_id = :p", c=new_cost, p=l.product_id)
        execute(conn, "INSERT INTO goods_receipt_item (grn_id, product_id, batch_id, qty, unit_cost, batch_no, expiry_date) "
                      "VALUES (:g, :p, :b, :q, :c, :bn, :e)",
                g=grn_id, p=l.product_id, b=batch_id, q=l.qty, c=l.unit_cost, bn=l.batch_no, e=l.expiry_date)
        add_stock(conn, outlet_id=ctx.outlet_id, product_id=l.product_id, qty=l.qty, movement_type="RECEIPT",
                  ref_type="goods_receipt", ref_id=grn_id, user_id=ctx.user_id, bdate=bdate, unit_cost=l.unit_cost,
                  batch_id=batch_id)
        if po:
            execute(conn, "UPDATE purchase_order_item SET qty_received = qty_received + :q "
                          "WHERE po_id = :po AND product_id = :p", q=l.qty, po=po["po_id"], p=l.product_id)

    if po:
        open_lines = scalar(conn, "SELECT COUNT(*) FROM purchase_order_item WHERE po_id = :po "
                                  "AND qty_received < qty_ordered", po=po["po_id"])
        execute(conn, "UPDATE purchase_order SET status = :s WHERE po_id = :po",
                s="CLOSED" if open_lines == 0 else "PARTIAL", po=po["po_id"])
    return {"grn_id": grn_id, "po_status": None if not po else ("CLOSED" if open_lines == 0 else "PARTIAL")}
