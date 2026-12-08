"""Checkout, hold and returns: the workflows in "Key workflows" and "Data integrity".

Lock order everywhere (deadlock avoidance): outlet -> inventory by product_id -> customer.
"""
from collections import defaultdict
from datetime import timedelta
from decimal import Decimal
from typing import Any, Dict, List, Optional
from uuid import UUID

from fastapi import HTTPException

from .. import config
from ..common import approval, audit, business_date, money, remove_stock_fefo, add_stock
from ..db import execute, one, rows, scalar
from ..deps import Ctx
from ..schemas import CartLine, CheckoutIn, HoldIn, ReturnIn

HUNDRED = Decimal("100")


# ---------------------------------------------------------------- pricing
def price_cart(ctx: Ctx, lines: List[CartLine], bill_discount_pct: Decimal) -> Dict[str, Any]:
    """Prices always come from the database, never from the client."""
    ids = sorted({l.product_id for l in lines})
    products = {
        p["product_id"]: p
        for p in rows(
            ctx.conn,
            "SELECT product_id, sku, name, selling_price, cost_price, tax_rate, is_batch_tracked, is_active "
            "FROM product WHERE product_id = ANY(:ids)",
            ids=ids,
        )
    }
    priced, max_pct = [], Decimal("0")
    subtotal = discount_total = tax_total = Decimal("0")
    for n, l in enumerate(lines, start=1):
        p = products.get(l.product_id)
        if p is None or not p["is_active"]:
            raise HTTPException(400, f"Product {l.product_id} is not for sale")
        gross = money(l.qty * p["selling_price"])
        # Line and bill discounts compound: effective = 1 - (1-line)(1-bill)
        eff_pct = HUNDRED - (HUNDRED - l.discount_pct) * (HUNDRED - bill_discount_pct) / HUNDRED
        max_pct = max(max_pct, eff_pct)
        discount = money(gross * eff_pct / HUNDRED)
        net = gross - discount
        tax = money(net * p["tax_rate"] / HUNDRED)
        priced.append(
            {
                "line_no": n, "product_id": p["product_id"], "name": p["name"], "sku": p["sku"],
                "qty": l.qty, "unit_price": p["selling_price"], "unit_cost": p["cost_price"],
                "discount": discount, "tax_rate": p["tax_rate"], "tax_amount": tax,
                "line_total": net + tax, "is_batch_tracked": p["is_batch_tracked"],
            }
        )
        subtotal += gross
        discount_total += discount
        tax_total += tax
    return {
        "lines": priced, "subtotal": subtotal, "discount_total": discount_total, "tax_total": tax_total,
        "grand_total": subtotal - discount_total + tax_total, "max_discount_pct": max_pct,
    }


def _open_shift(ctx: Ctx) -> Dict[str, Any]:
    s = one(
        ctx.conn,
        "SELECT shift_id, outlet_id FROM shift WHERE user_id = :u AND closed_at IS NULL",
        u=ctx.user_id,
    )
    if s is None:
        raise HTTPException(409, "Open a shift before selling")
    if s["outlet_id"] != ctx.outlet_id:
        raise HTTPException(409, "Your open shift is at another outlet")
    return s


def _check_customer(ctx: Ctx, customer_id: Optional[int]) -> None:
    if customer_id is not None and scalar(
        ctx.conn, "SELECT 1 FROM customer WHERE customer_id = :c AND erased_at IS NULL", c=customer_id
    ) is None:
        raise HTTPException(400, "Unknown customer")


# ---------------------------------------------------------------- checkout
def sale_detail(ctx: Ctx, sale_id: int) -> Dict[str, Any]:
    s = one(
        ctx.conn,
        "SELECT s.*, o.name AS outlet_name, o.code AS outlet_code, o.address AS outlet_address, "
        "o.tax_reg_no AS outlet_tax_reg_no, u.name AS cashier, c.name AS customer_name, c.phone AS customer_phone "
        "FROM sale s JOIN outlet o USING (outlet_id) JOIN app_user u ON u.user_id = s.created_by "
        "LEFT JOIN customer c ON c.customer_id = s.customer_id WHERE s.sale_id = :id",
        id=sale_id,
    )
    if s is None:
        raise HTTPException(404, "Sale not found")
    if ctx.role != "ADMIN" and s["outlet_id"] != ctx.outlet_id:
        raise HTTPException(404, "Sale not found")
    s["items"] = rows(
        ctx.conn,
        "SELECT si.sale_item_id, si.line_no, si.product_id, p.sku, p.name, si.qty, si.unit_price, si.discount, "
        "si.tax_rate, si.tax_amount, si.line_total, "
        "COALESCE((SELECT SUM(ri.qty) FROM return_item ri WHERE ri.sale_item_id = si.sale_item_id), 0) AS returned_qty "
        "FROM sale_item si JOIN product p USING (product_id) WHERE si.sale_id = :id ORDER BY si.line_no",
        id=sale_id,
    )
    s["payments"] = rows(
        ctx.conn, "SELECT method, amount, reference FROM payment WHERE sale_id = :id ORDER BY payment_id", id=sale_id
    )
    s["returns"] = rows(
        ctx.conn,
        "SELECT return_id, return_no, total, refund_method, created_at FROM sale_return "
        "WHERE original_sale_id = :id ORDER BY return_id",
        id=sale_id,
    )
    return s


def checkout(ctx: Ctx, body: CheckoutIn, idempotency_key: UUID) -> Dict[str, Any]:
    conn = ctx.conn
    # Idempotent checkout: a retried Pay returns the first result instead of selling twice.
    existing = scalar(conn, "SELECT sale_id FROM sale WHERE idempotency_key = :k", k=idempotency_key)
    if existing:
        return {"replayed": True, **sale_detail(ctx, existing)}

    shift = _open_shift(ctx)
    _check_customer(ctx, body.customer_id)
    cart = price_cart(ctx, body.lines, body.bill_discount_pct)

    # Discounts above the cashier's limit need a manager PIN.
    over_limit = cart["max_discount_pct"] > Decimal(ctx.user["discount_limit_pct"])
    approved_by = approval(ctx, over_limit, body.override_pin)

    # Tender must equal the bill. Cash change is worked out on screen.
    paid = sum((money(p.amount) for p in body.payments), Decimal("0"))
    if paid != cart["grand_total"]:
        raise HTTPException(400, f"Payments total {paid} but the bill is {cart['grand_total']}")
    points_used = sum((p.amount for p in body.payments if p.method == "POINTS"), Decimal("0"))
    credit_used = sum((p.amount for p in body.payments if p.method == "CREDIT"), Decimal("0"))
    if (points_used or credit_used) and body.customer_id is None:
        raise HTTPException(400, "Points and store credit need a customer on the bill")
    points_to_redeem = 0
    if points_used:
        pts = points_used / config.POINT_VALUE
        if pts != pts.to_integral_value():
            raise HTTPException(400, "Points redeem in whole points")
        points_to_redeem = int(pts)

    bdate = business_date(conn, ctx.outlet_id)

    # 1. Next bill number for this outlet, gap-free: the row lock serialises bill numbers.
    bill_no = scalar(
        conn,
        "UPDATE outlet SET last_bill_no = last_bill_no + 1 WHERE outlet_id = :o RETURNING last_bill_no",
        o=ctx.outlet_id,
    )

    # 2. Stock: lock rows in product_id order and report every short line at once.
    need: Dict[int, Decimal] = defaultdict(Decimal)
    for l in cart["lines"]:
        need[l["product_id"]] += l["qty"]
    stock = {
        r["product_id"]: r["qty_on_hand"]
        for r in rows(
            conn,
            "SELECT product_id, qty_on_hand FROM inventory WHERE outlet_id = :o AND product_id = ANY(:ids) "
            "ORDER BY product_id FOR UPDATE",
            o=ctx.outlet_id, ids=sorted(need),
        )
    }
    short = [
        {"product_id": l["product_id"], "name": l["name"], "on_hand": stock.get(l["product_id"], 0),
         "wanted": need[l["product_id"]]}
        for l in cart["lines"]
        if stock.get(l["product_id"], Decimal("0")) < need[l["product_id"]]
    ]
    if short:
        # Raising rolls back the whole transaction, including the bill number.
        raise HTTPException(409, {"message": "Not enough stock", "short": short})

    # 3. Header, lines, payments
    points_earned = int(cart["grand_total"] // config.LOYALTY_EARN_PER) if body.customer_id else 0
    sale_id = scalar(
        conn,
        "INSERT INTO sale (outlet_id, bill_no, shift_id, customer_id, status, business_date, idempotency_key, "
        "subtotal, discount_total, tax_total, grand_total, points_earned, approved_by, note, created_by) "
        "VALUES (:o, :b, :sh, :c, 'COMPLETED', :d, :k, :st, :dt, :tt, :gt, :pe, :ap, :n, :u) RETURNING sale_id",
        o=ctx.outlet_id, b=bill_no, sh=shift["shift_id"], c=body.customer_id, d=bdate, k=idempotency_key,
        st=cart["subtotal"], dt=cart["discount_total"], tt=cart["tax_total"], gt=cart["grand_total"],
        pe=points_earned, ap=approved_by, n=body.note, u=ctx.user_id,
    )
    for l in cart["lines"]:
        execute(
            conn,
            "INSERT INTO sale_item (sale_id, line_no, product_id, qty, unit_price, unit_cost, discount, tax_rate, "
            "tax_amount, line_total) VALUES (:s, :n, :p, :q, :up, :uc, :d, :tr, :ta, :lt)",
            s=sale_id, n=l["line_no"], p=l["product_id"], q=l["qty"], up=l["unit_price"], uc=l["unit_cost"],
            d=l["discount"], tr=l["tax_rate"], ta=l["tax_amount"], lt=l["line_total"],
        )
    for p in body.payments:
        execute(
            conn,
            "INSERT INTO payment (sale_id, method, amount, reference) VALUES (:s, :m, :a, :r)",
            s=sale_id, m=p.method, a=money(p.amount), r=p.reference,
        )

    # 4. Stock out, one ledger row per line (per batch for batch-tracked items), product_id order.
    for l in sorted(cart["lines"], key=lambda x: x["product_id"]):
        remove_stock_fefo(
            conn, outlet_id=ctx.outlet_id, product_id=l["product_id"], qty=l["qty"],
            batch_tracked=l["is_batch_tracked"], movement_type="SALE", ref_type="sale", ref_id=sale_id,
            user_id=ctx.user_id, bdate=bdate, unit_cost=l["unit_cost"],
        )

    # 5. Customer: loyalty and store credit (customer row locked last).
    if body.customer_id:
        cust = one(
            conn,
            "SELECT loyalty_points, store_credit FROM customer WHERE customer_id = :c FOR UPDATE",
            c=body.customer_id,
        )
        if cust["loyalty_points"] < points_to_redeem:
            raise HTTPException(400, f"Customer has only {cust['loyalty_points']} points")
        if cust["store_credit"] < credit_used:
            raise HTTPException(400, f"Customer has only {cust['store_credit']} store credit")
        execute(
            conn,
            "UPDATE customer SET loyalty_points = loyalty_points + :earn - :spend, "
            "store_credit = store_credit - :credit WHERE customer_id = :c",
            earn=points_earned, spend=points_to_redeem, credit=credit_used, c=body.customer_id,
        )
        for change in (points_earned, -points_to_redeem):
            if change:
                execute(
                    conn,
                    "INSERT INTO loyalty_ledger (customer_id, sale_id, points_change) VALUES (:c, :s, :p)",
                    c=body.customer_id, s=sale_id, p=change,
                )

    if approved_by:
        audit(conn, ctx.user_id, "DISCOUNT_OVERRIDE", "sale", sale_id,
              new={"max_discount_pct": cart["max_discount_pct"], "approved_by": approved_by})

    # Run the deferred "payments = total" check now, so a failure is a clean 409, not a commit error.
    execute(conn, "SET CONSTRAINTS ALL IMMEDIATE")
    return {"replayed": False, **sale_detail(ctx, sale_id)}


# ---------------------------------------------------------------- hold / resume / void
def hold(ctx: Ctx, body: HoldIn) -> Dict[str, Any]:
    """A held bill is a draft: no bill number, no stock effect."""
    shift = _open_shift(ctx)
    _check_customer(ctx, body.customer_id)
    cart = price_cart(ctx, body.lines, body.bill_discount_pct)
    bdate = business_date(ctx.conn, ctx.outlet_id)
    sale_id = scalar(
        ctx.conn,
        "INSERT INTO sale (outlet_id, shift_id, customer_id, status, business_date, subtotal, discount_total, "
        "tax_total, grand_total, note, created_by) VALUES (:o, :sh, :c, 'HELD', :d, :st, :dt, :tt, :gt, :n, :u) "
        "RETURNING sale_id",
        o=ctx.outlet_id, sh=shift["shift_id"], c=body.customer_id, d=bdate, st=cart["subtotal"],
        dt=cart["discount_total"], tt=cart["tax_total"], gt=cart["grand_total"], n=body.note, u=ctx.user_id,
    )
    for l, src in zip(cart["lines"], body.lines):
        execute(
            ctx.conn,
            "INSERT INTO sale_item (sale_id, line_no, product_id, qty, unit_price, unit_cost, discount, tax_rate, "
            "tax_amount, line_total) VALUES (:s, :n, :p, :q, :up, :uc, :d, :tr, :ta, :lt)",
            s=sale_id, n=l["line_no"], p=l["product_id"], q=l["qty"], up=l["unit_price"], uc=l["unit_cost"],
            d=l["discount"], tr=l["tax_rate"], ta=l["tax_amount"], lt=l["line_total"],
        )
    return {"sale_id": sale_id, "grand_total": cart["grand_total"]}


def void_held(ctx: Ctx, sale_id: int, reason: str) -> Dict[str, Any]:
    s = one(ctx.conn, "SELECT sale_id, outlet_id, status FROM sale WHERE sale_id = :id FOR UPDATE", id=sale_id)
    if s is None or s["outlet_id"] != ctx.outlet_id:
        raise HTTPException(404, "Sale not found")
    if s["status"] != "HELD":
        raise HTTPException(409, "Only a held bill can be voided. A paid bill is reversed with a return.")
    execute(ctx.conn, "UPDATE sale SET status = 'VOIDED', note = :n WHERE sale_id = :id", n=reason, id=sale_id)
    audit(ctx.conn, ctx.user_id, "VOID_HELD" if reason != "resumed" else "RESUME_HELD", "sale", sale_id)
    return {"sale_id": sale_id, "status": "VOIDED"}


def resume_held(ctx: Ctx, sale_id: int) -> Dict[str, Any]:
    detail = sale_detail(ctx, sale_id)
    if detail["status"] != "HELD":
        raise HTTPException(409, "This bill is no longer on hold")
    disc_pct = {
        i["product_id"]: (i["discount"] / (i["qty"] * i["unit_price"]) * HUNDRED) if i["qty"] * i["unit_price"] else 0
        for i in detail["items"]
    }
    void_held(ctx, sale_id, "resumed")
    return {
        "customer_id": detail["customer_id"],
        "lines": [
            {"product_id": i["product_id"], "qty": i["qty"], "discount_pct": round(disc_pct[i["product_id"]], 2)}
            for i in detail["items"]
        ],
    }


# ---------------------------------------------------------------- returns
def create_return(ctx: Ctx, body: ReturnIn) -> Dict[str, Any]:
    conn = ctx.conn
    sale = one(
        conn,
        "SELECT sale_id, outlet_id, status, customer_id, grand_total, points_earned, business_date, created_at "
        "FROM sale WHERE sale_id = :id",
        id=body.sale_id,
    )
    if sale is None or sale["outlet_id"] != ctx.outlet_id or sale["status"] != "COMPLETED":
        raise HTTPException(404, "Completed sale not found at this outlet")
    if body.refund_method == "CREDIT" and sale["customer_id"] is None:
        raise HTTPException(400, "Store credit needs a customer on the original bill")
    shift = _open_shift(ctx)

    items = {
        i["sale_item_id"]: i
        for i in rows(
            conn,
            "SELECT si.sale_item_id, si.product_id, si.qty, si.line_total, si.unit_cost, p.is_batch_tracked, "
            "COALESCE((SELECT SUM(ri.qty) FROM return_item ri WHERE ri.sale_item_id = si.sale_item_id), 0) AS returned "
            "FROM sale_item si JOIN product p USING (product_id) WHERE si.sale_id = :id FOR UPDATE OF si",
            id=body.sale_id,
        )
    }
    total = Decimal("0")
    planned = []
    asked: Dict[int, Decimal] = defaultdict(Decimal)
    for l in body.lines:
        it = items.get(l.sale_item_id)
        if it is None:
            raise HTTPException(400, f"Line {l.sale_item_id} is not on this bill")
        asked[l.sale_item_id] += l.qty
        if asked[l.sale_item_id] > it["qty"] - it["returned"]:
            raise HTTPException(400, f"Cannot return more than was sold (line {l.sale_item_id})")
        refund = money(it["line_total"] * l.qty / it["qty"])
        total += refund
        planned.append((l, it, refund))

    # Past the return window or above the value limit -> manager approval
    age_days = (business_date(conn, ctx.outlet_id) - sale["business_date"]).days
    needs_ok = age_days > config.RETURN_WINDOW_DAYS or total > config.RETURN_APPROVAL_LIMIT
    approved_by = approval(ctx, needs_ok, body.override_pin)

    bdate = business_date(conn, ctx.outlet_id)
    return_no = scalar(
        conn,
        "UPDATE outlet SET last_return_no = last_return_no + 1 WHERE outlet_id = :o RETURNING last_return_no",
        o=ctx.outlet_id,
    )
    # Reverse loyalty points earned on the returned share of the bill.
    points_back = 0
    if sale["customer_id"] and sale["points_earned"] and sale["grand_total"] > 0:
        points_back = int(Decimal(sale["points_earned"]) * total / sale["grand_total"])

    return_id = scalar(
        conn,
        "INSERT INTO sale_return (outlet_id, return_no, original_sale_id, shift_id, reason, refund_method, total, "
        "points_reversed, business_date, created_by, approved_by) "
        "VALUES (:o, :n, :s, :sh, :r, :m, :t, :pr, :d, :u, :a) RETURNING return_id",
        o=ctx.outlet_id, n=return_no, s=body.sale_id, sh=shift["shift_id"], r=body.reason, m=body.refund_method,
        t=total, pr=points_back, d=bdate, u=ctx.user_id, a=approved_by,
    )
    for l, it, refund in sorted(planned, key=lambda x: x[1]["product_id"]):
        execute(
            conn,
            "INSERT INTO return_item (return_id, sale_item_id, qty, refund_amount, restock) "
            "VALUES (:r, :si, :q, :a, :rs)",
            r=return_id, si=l.sale_item_id, q=l.qty, a=refund, rs=l.restock,
        )
        if l.restock:
            add_stock(conn, outlet_id=ctx.outlet_id, product_id=it["product_id"], qty=l.qty,
                      movement_type="RETURN", ref_type="sale_return", ref_id=return_id, user_id=ctx.user_id,
                      bdate=bdate, unit_cost=it["unit_cost"])

    if sale["customer_id"]:
        cust = one(conn, "SELECT loyalty_points FROM customer WHERE customer_id = :c FOR UPDATE",
                   c=sale["customer_id"])
        points_back = min(points_back, cust["loyalty_points"])
        credit = total if body.refund_method == "CREDIT" else Decimal("0")
        execute(
            conn,
            "UPDATE customer SET loyalty_points = loyalty_points - :p, store_credit = store_credit + :c "
            "WHERE customer_id = :id",
            p=points_back, c=credit, id=sale["customer_id"],
        )
        if points_back:
            execute(
                conn,
                "INSERT INTO loyalty_ledger (customer_id, sale_id, return_id, points_change) VALUES (:c, :s, :r, :p)",
                c=sale["customer_id"], s=body.sale_id, r=return_id, p=-points_back,
            )

    audit(conn, ctx.user_id, "RETURN", "sale_return", return_id,
          new={"sale_id": body.sale_id, "total": total, "approved_by": approved_by})
    return {
        "return_id": return_id, "return_no": return_no, "total": total, "refund_method": body.refund_method,
        "points_reversed": points_back, "approved_by": approved_by,
    }
