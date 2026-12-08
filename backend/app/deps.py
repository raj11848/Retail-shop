"""Request context: who is calling, from which outlet, inside which transaction."""
from dataclasses import dataclass
from typing import Any, Callable, Dict, Optional

import jwt
from fastapi import Depends, Header, HTTPException
from sqlalchemy.engine import Connection

from .db import get_conn, one
from .security import read_token

CASHIER, MANAGER, CLERK, ADMIN = "CASHIER", "MANAGER", "CLERK", "ADMIN"
ALL_ROLES = (CASHIER, MANAGER, CLERK, ADMIN)


@dataclass
class Ctx:
    conn: Connection
    user: Dict[str, Any]
    header_outlet_id: Optional[int]

    @property
    def user_id(self) -> int:
        return self.user["user_id"]

    @property
    def role(self) -> str:
        return self.user["role"]

    @property
    def is_manager(self) -> bool:
        return self.role in (MANAGER, ADMIN)

    @property
    def outlet_id(self) -> int:
        """The outlet this request acts on. Staff are pinned to their own outlet;
        an admin picks one with the X-Outlet-Id header."""
        if self.role != ADMIN:
            return self.user["outlet_id"]
        if self.header_outlet_id is None:
            raise HTTPException(400, "Choose an outlet first (X-Outlet-Id header)")
        return self.header_outlet_id


def get_ctx(
    conn: Connection = Depends(get_conn),
    authorization: Optional[str] = Header(None),
    x_outlet_id: Optional[int] = Header(None),
) -> Ctx:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Not signed in")
    try:
        claims = read_token(authorization.split(" ", 1)[1])
    except jwt.PyJWTError:
        raise HTTPException(401, "Session expired, sign in again")
    user = one(
        conn,
        "SELECT user_id, outlet_id, name, username, role, discount_limit_pct, is_active "
        "FROM app_user WHERE user_id = :id",
        id=int(claims["sub"]),
    )
    if user is None or not user["is_active"]:
        raise HTTPException(401, "Account disabled")
    if x_outlet_id is not None and user["role"] == ADMIN:
        if one(conn, "SELECT 1 AS ok FROM outlet WHERE outlet_id = :o AND is_active", o=x_outlet_id) is None:
            raise HTTPException(400, "Unknown outlet")
    return Ctx(conn=conn, user=user, header_outlet_id=x_outlet_id)


def roles(*allowed: str) -> Callable[..., Ctx]:
    """Dependency factory: only these roles may call the endpoint."""

    def check(ctx: Ctx = Depends(get_ctx)) -> Ctx:
        if ctx.role not in allowed:
            raise HTTPException(403, f"{ctx.role.title()} accounts cannot do this")
        return ctx

    return check
