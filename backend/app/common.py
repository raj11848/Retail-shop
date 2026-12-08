"""Helpers shared by the workflows: money rounding, business dates, audit, manager overrides."""
import json
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Optional

from fastapi import HTTPException
from sqlalchemy.engine import Connection

try:
    from zoneinfo import ZoneInfo
except ImportError:  # pragma: no cover
    from backports.zoneinfo import ZoneInfo  # type: ignore

from .db import execute, one, rows, scalar
from .security import verify_secret

CENT = Decimal("0.01")


def money(x: Any) -> Decimal:
    return Decimal(x).quantize(CENT, rounding=ROUND_HALF_UP)


def business_date(conn: Connection, outlet_id: int) -> date:
    """Today in the outlet's timezone; if today is already closed, the next open day.
    ("later corrections go to the next business day")"""
    tz = scalar(conn, "SELECT timezone FROM outlet WHERE outlet_id = :o", o=outlet_id) or "UTC"
    d = datetime.now(ZoneInfo(tz)).date()
    while scalar(
        conn, "SELECT 1 FROM day_close WHERE outlet_id = :o AND business_date = :d", o=outlet_id, d=d
    ):
        d += timedelta(days=1)
    return d


def _jsonable(v: Any) -> Any:
    return json.dumps(v, default=str) if v is not None else None


def audit(
    conn: Connection,
    user_id: Optional[int],
    action: str,
    entity: str,
    entity_id: Optional[int],
    old: Any = None,
    new: Any = None,
) -> None:
    """Written in the same transaction as the change it records."""
    execute(
        conn,
        "INSERT INTO audit_log (user_id, action, entity, entity_id, old_value, new_value) "
        "VALUES (:u, :a, :e, :i, CAST(:o AS JSONB), CAST(:n AS JSONB))",
        u=user_id, a=action, e=entity, i=entity_id, o=_jsonable(old), n=_jsonable(new),
    )


def verify_override(conn: Connection, outlet_id: int, pin: Optional[str]) -> int:
    """A manager PIN tied to a manager's own account. Returns that manager's user_id."""
    if not pin:
        raise HTTPException(403, "Manager approval needed: enter a manager PIN")
    managers = rows(
        conn,
        "SELECT user_id, pin_hash FROM app_user WHERE is_active AND pin_hash IS NOT NULL "
        "AND (role = 'ADMIN' OR (role = 'MANAGER' AND outlet_id = :o))",
        o=outlet_id,
    )
    for m in managers:
        if verify_secret(m["pin_hash"], pin):
            return m["user_id"]
    raise HTTPException(403, "Manager PIN not recognised")


def approval(ctx: Any, needed: bool, pin: Optional[str]) -> Optional[int]:
    """Who approved an over-limit action: the caller if they are a manager, else the PIN owner."""
    if not needed:
        return None
    if ctx.is_manager:
        return ctx.user_id
    return verify_override(ctx.conn, ctx.outlet_id, pin)


def ensure_inventory_rows(conn: Connection, outlet_id: Optional[int] = None, product_id: Optional[int] = None) -> None:
    """Every (outlet, product) pair has an inventory row, so the stock ledger's FK always resolves."""
    execute(
        conn,
        "INSERT INTO inventory (outlet_id, product_id) "
        "SELECT o.outlet_id, p.product_id FROM outlet o CROSS JOIN product p "
        "WHERE (CAST(:o AS BIGINT) IS NULL OR o.outlet_id = :o) "
        "AND (CAST(:p AS BIGINT) IS NULL OR p.product_id = :p) "
        "ON CONFLICT DO NOTHING",
        o=outlet_id, p=product_id,
    )


def get_or_404(conn: Connection, sql: str, what: str, **params: Any) -> dict:
    r = one(conn, sql, **params)
    if r is None:
        raise HTTPException(404, f"{what} not found")
    return r


def add_stock(
    conn: Connection,
    *,
    outlet_id: int,
    product_id: int,
    qty: Decimal,
    movement_type: str,
    ref_type: str,
    ref_id: int,
    user_id: int,
    bdate: date,
    unit_cost: Optional[Decimal] = None,
    batch_id: Optional[int] = None,
) -> None:
    """Change stock: update the cached total and append to the ledger, in the same transaction.
    A decrease only succeeds if enough stock is on hand (conditional update)."""
    res = execute(
        conn,
        "UPDATE inventory SET qty_on_hand = qty_on_hand + :q, row_version = row_version + 1 "
        "WHERE outlet_id = :o AND product_id = :p AND qty_on_hand + :q >= 0",
        q=qty, o=outlet_id, p=product_id,
    )
    if res.rowcount != 1:
        name = scalar(conn, "SELECT name FROM product WHERE product_id = :p", p=product_id)
        raise HTTPException(409, {"message": "Not enough stock", "short": [{"product_id": product_id, "name": name}]})
    if batch_id is not None:
        res = execute(
            conn,
            "UPDATE product_batch SET qty = qty + :q WHERE batch_id = :b AND qty + :q >= 0",
            q=qty, b=batch_id,
        )
        if res.rowcount != 1:
            raise HTTPException(409, "Not enough stock in batch")
    execute(
        conn,
        "INSERT INTO stock_movement (outlet_id, product_id, batch_id, qty_change, movement_type, "
        "ref_type, ref_id, unit_cost, business_date, created_by) "
        "VALUES (:o, :p, :b, :q, :t, :rt, :ri, :c, :d, :u)",
        o=outlet_id, p=product_id, b=batch_id, q=qty, t=movement_type, rt=ref_type, ri=ref_id,
        c=unit_cost, d=bdate, u=user_id,
    )


def remove_stock_fefo(
    conn: Connection,
    *,
    outlet_id: int,
    product_id: int,
    qty: Decimal,
    batch_tracked: bool,
    movement_type: str,
    ref_type: str,
    ref_id: int,
    user_id: int,
    bdate: date,
    unit_cost: Optional[Decimal] = None,
) -> None:
    """Take stock out. For batch-tracked products, draw from the earliest-expiring batches first."""
    if not batch_tracked:
        add_stock(conn, outlet_id=outlet_id, product_id=product_id, qty=-qty, movement_type=movement_type,
                  ref_type=ref_type, ref_id=ref_id, user_id=user_id, bdate=bdate, unit_cost=unit_cost)
        return
    remaining = qty
    batches = rows(
        conn,
        "SELECT batch_id, qty FROM product_batch WHERE outlet_id = :o AND product_id = :p AND qty > 0 "
        "ORDER BY expiry_date NULLS LAST, batch_id FOR UPDATE",
        o=outlet_id, p=product_id,
    )
    for b in batches:
        if remaining <= 0:
            break
        take = min(remaining, b["qty"])
        add_stock(conn, outlet_id=outlet_id, product_id=product_id, qty=-take, movement_type=movement_type,
                  ref_type=ref_type, ref_id=ref_id, user_id=user_id, bdate=bdate, unit_cost=unit_cost,
                  batch_id=b["batch_id"])
        remaining -= take
    if remaining > 0:
        # Stock not assigned to any batch (e.g. opening balance): take it without a batch.
        add_stock(conn, outlet_id=outlet_id, product_id=product_id, qty=-remaining, movement_type=movement_type,
                  ref_type=ref_type, ref_id=ref_id, user_id=user_id, bdate=bdate, unit_cost=unit_cost)
