"""Database engine and the per-request transaction.

Every request runs inside exactly one transaction (engine.begin): either every row a
workflow writes lands, or none do. That is the "Atomic writes" rule in the design doc.
"""
from typing import Any, Dict, Iterator, List, Optional

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Connection, Engine

from . import config

_engine: Optional[Engine] = None


def get_engine() -> Engine:
    global _engine
    if _engine is None:
        _engine = create_engine(config.DATABASE_URL, pool_pre_ping=True, pool_size=10, max_overflow=20)
    return _engine


def set_engine(engine: Engine) -> None:
    """Used by tests to point the app at the test database."""
    global _engine
    _engine = engine


def get_conn() -> Iterator[Connection]:
    with get_engine().begin() as conn:
        yield conn


def rows(conn: Connection, sql: str, **params: Any) -> List[Dict[str, Any]]:
    return [dict(r._mapping) for r in conn.execute(text(sql), params)]


def one(conn: Connection, sql: str, **params: Any) -> Optional[Dict[str, Any]]:
    r = conn.execute(text(sql), params).first()
    return dict(r._mapping) if r is not None else None


def scalar(conn: Connection, sql: str, **params: Any) -> Any:
    return conn.execute(text(sql), params).scalar()


def execute(conn: Connection, sql: str, **params: Any) -> Any:
    return conn.execute(text(sql), params)
