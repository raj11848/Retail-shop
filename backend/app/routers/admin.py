"""Auth, outlets, users, categories, suppliers, audit log."""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.engine import Connection

from ..common import audit, ensure_inventory_rows, get_or_404
from ..db import execute, get_conn, one, rows, scalar
from ..deps import ADMIN, ALL_ROLES, CLERK, MANAGER, Ctx, get_ctx, roles
from ..schemas import (CategoryIn, LoginIn, OutletIn, OutletPatch, SupplierIn, SupplierPatch, UserIn,
                       UserPatch)
from ..security import hash_secret, make_token, verify_secret

router = APIRouter()

USER_COLS = "user_id, outlet_id, name, username, role, discount_limit_pct, is_active, (pin_hash IS NOT NULL) AS has_pin"


# ---------------------------------------------------------------- auth
@router.post("/auth/login", tags=["auth"])
def login(body: LoginIn, conn: Connection = Depends(get_conn)):
    u = one(conn, "SELECT * FROM app_user WHERE username = :u", u=body.username.strip().lower())
    if u is None or not u["is_active"] or not verify_secret(u["password_hash"], body.password):
        raise HTTPException(401, "Wrong username or password")
    audit(conn, u["user_id"], "LOGIN", "app_user", u["user_id"])
    user = one(conn, f"SELECT {USER_COLS} FROM app_user WHERE user_id = :id", id=u["user_id"])
    return {"token": make_token(u), "user": user}


@router.get("/auth/me", tags=["auth"])
def me(ctx: Ctx = Depends(get_ctx)):
    user = one(ctx.conn, f"SELECT {USER_COLS} FROM app_user WHERE user_id = :id", id=ctx.user_id)
    return user


# ---------------------------------------------------------------- outlets
@router.get("/outlets", tags=["admin"])
def list_outlets(ctx: Ctx = Depends(get_ctx)):
    return rows(ctx.conn, "SELECT outlet_id, code, name, address, phone, timezone, tax_reg_no, is_active "
                          "FROM outlet ORDER BY code")


@router.post("/outlets", tags=["admin"], status_code=201)
def create_outlet(body: OutletIn, ctx: Ctx = Depends(roles(ADMIN))):
    oid = scalar(
        ctx.conn,
        "INSERT INTO outlet (code, name, address, phone, timezone, tax_reg_no) "
        "VALUES (:c, :n, :a, :p, :tz, :t) RETURNING outlet_id",
        c=body.code.upper(), n=body.name, a=body.address, p=body.phone, tz=body.timezone, t=body.tax_reg_no,
    )
    ensure_inventory_rows(ctx.conn, outlet_id=oid)
    audit(ctx.conn, ctx.user_id, "CREATE", "outlet", oid, new=body.model_dump())
    return {"outlet_id": oid}


@router.patch("/outlets/{outlet_id}", tags=["admin"])
def update_outlet(outlet_id: int, body: OutletPatch, ctx: Ctx = Depends(roles(ADMIN))):
    return _patch(ctx, "outlet", "outlet_id", outlet_id, body.model_dump(exclude_unset=True))


# ---------------------------------------------------------------- users
@router.get("/users", tags=["admin"])
def list_users(ctx: Ctx = Depends(roles(ADMIN, MANAGER))):
    if ctx.role == ADMIN:
        return rows(ctx.conn, f"SELECT {USER_COLS} FROM app_user ORDER BY username")
    return rows(ctx.conn, f"SELECT {USER_COLS} FROM app_user WHERE outlet_id = :o ORDER BY username",
                o=ctx.outlet_id)


@router.post("/users", tags=["admin"], status_code=201)
def create_user(body: UserIn, ctx: Ctx = Depends(roles(ADMIN))):
    if body.role not in ALL_ROLES:
        raise HTTPException(400, "Unknown role")
    if body.role != ADMIN and body.outlet_id is None:
        raise HTTPException(400, "Staff accounts need an outlet")
    uid = scalar(
        ctx.conn,
        "INSERT INTO app_user (outlet_id, name, username, password_hash, pin_hash, role, discount_limit_pct) "
        "VALUES (:o, :n, :u, :pw, :pin, :r, :d) RETURNING user_id",
        o=body.outlet_id if body.role != ADMIN else None, n=body.name, u=body.username.strip().lower(),
        pw=hash_secret(body.password), pin=hash_secret(body.pin) if body.pin else None, r=body.role,
        d=body.discount_limit_pct,
    )
    audit(ctx.conn, ctx.user_id, "CREATE", "app_user", uid,
          new={"username": body.username, "role": body.role, "outlet_id": body.outlet_id})
    return {"user_id": uid}


@router.patch("/users/{user_id}", tags=["admin"])
def update_user(user_id: int, body: UserPatch, ctx: Ctx = Depends(roles(ADMIN))):
    data = body.model_dump(exclude_unset=True)
    if "role" in data and data["role"] not in ALL_ROLES:
        raise HTTPException(400, "Unknown role")
    if "password" in data:
        data["password_hash"] = hash_secret(data.pop("password"))
    if "pin" in data:
        pin = data.pop("pin")
        data["pin_hash"] = hash_secret(pin) if pin else None
    old = one(ctx.conn, f"SELECT {USER_COLS} FROM app_user WHERE user_id = :id", id=user_id)
    result = _patch(ctx, "app_user", "user_id", user_id, data, audit_it=False)
    shown = {k: v for k, v in data.items() if not k.endswith("_hash")}
    audit(ctx.conn, ctx.user_id, "ROLE_CHANGE" if "role" in data else "UPDATE", "app_user", user_id,
          old=old, new=shown)
    return result


# ---------------------------------------------------------------- categories
@router.get("/categories", tags=["catalog"])
def list_categories(ctx: Ctx = Depends(get_ctx)):
    return rows(ctx.conn, "SELECT category_id, parent_id, name FROM category ORDER BY name")


@router.post("/categories", tags=["catalog"], status_code=201)
def create_category(body: CategoryIn, ctx: Ctx = Depends(roles(ADMIN))):
    cid = scalar(ctx.conn, "INSERT INTO category (name, parent_id) VALUES (:n, :p) RETURNING category_id",
                 n=body.name, p=body.parent_id)
    return {"category_id": cid}


@router.patch("/categories/{category_id}", tags=["catalog"])
def update_category(category_id: int, body: CategoryIn, ctx: Ctx = Depends(roles(ADMIN))):
    if body.parent_id == category_id:
        raise HTTPException(400, "A category cannot be its own parent")
    return _patch(ctx, "category", "category_id", category_id, body.model_dump())


# ---------------------------------------------------------------- suppliers
@router.get("/suppliers", tags=["purchasing"])
def list_suppliers(ctx: Ctx = Depends(roles(ADMIN, MANAGER, CLERK))):
    return rows(ctx.conn, "SELECT * FROM supplier ORDER BY name")


@router.post("/suppliers", tags=["purchasing"], status_code=201)
def create_supplier(body: SupplierIn, ctx: Ctx = Depends(roles(ADMIN))):
    sid = scalar(
        ctx.conn,
        "INSERT INTO supplier (name, phone, email, tax_reg_no, payment_terms_days) "
        "VALUES (:n, :p, :e, :t, :d) RETURNING supplier_id",
        n=body.name, p=body.phone, e=body.email, t=body.tax_reg_no, d=body.payment_terms_days,
    )
    return {"supplier_id": sid}


@router.patch("/suppliers/{supplier_id}", tags=["purchasing"])
def update_supplier(supplier_id: int, body: SupplierPatch, ctx: Ctx = Depends(roles(ADMIN))):
    return _patch(ctx, "supplier", "supplier_id", supplier_id, body.model_dump(exclude_unset=True))


# ---------------------------------------------------------------- audit
@router.get("/audit", tags=["admin"])
def audit_log(entity: Optional[str] = None, limit: int = 200, ctx: Ctx = Depends(roles(ADMIN, MANAGER))):
    return rows(
        ctx.conn,
        "SELECT a.*, u.username FROM audit_log a LEFT JOIN app_user u USING (user_id) "
        "WHERE (CAST(:e AS TEXT) IS NULL OR a.entity = :e) "
        "AND (:admin OR u.outlet_id = :o) ORDER BY a.audit_id DESC LIMIT :l",
        e=entity, l=min(limit, 1000), admin=ctx.role == ADMIN,
        o=ctx.user["outlet_id"],
    )


# ---------------------------------------------------------------- helper
def _patch(ctx: Ctx, table: str, key: str, key_val: int, data: dict, audit_it: bool = True):
    """Update the given columns. Column names come from Pydantic models, never from the client."""
    old = get_or_404(ctx.conn, f"SELECT * FROM {table} WHERE {key} = :k", table.replace("_", " "), k=key_val)
    if data:
        sets = ", ".join(f"{col} = :{col}" for col in data)
        execute(ctx.conn, f"UPDATE {table} SET {sets} WHERE {key} = :k", k=key_val, **data)
    if audit_it:
        audit(ctx.conn, ctx.user_id, "UPDATE", table, key_val,
              old={k: old.get(k) for k in data}, new=data)
    return one(ctx.conn, f"SELECT * FROM {table} WHERE {key} = :k", k=key_val) if table != "app_user" else \
        one(ctx.conn, f"SELECT {USER_COLS} FROM app_user WHERE user_id = :k", k=key_val)
