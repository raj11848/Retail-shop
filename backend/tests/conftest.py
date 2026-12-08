import os
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text

TEST_URL = os.environ.get("TEST_DATABASE_URL", "postgresql+psycopg://retail:retail_dev@localhost:5432/retail_test")
os.environ["DATABASE_URL"] = TEST_URL

from app import db  # noqa: E402
from app.main import app  # noqa: E402
from scripts.init_db import DEMO_PASSWORD, MANAGER_PIN, create_schema, seed  # noqa: E402

_engine = create_engine(TEST_URL, pool_size=10, max_overflow=10)
db.set_engine(_engine)


@pytest.fixture()
def client():
    """A fresh database per test: schema + demo data."""
    create_schema(_engine, reset=True)
    with _engine.begin() as conn:
        seed(conn)
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def sql():
    def run(statement, **params):
        with _engine.begin() as conn:
            res = conn.execute(text(statement), params)
            return [dict(r._mapping) for r in res] if res.returns_rows else None

    return run


class Api:
    def __init__(self, client, username):
        self.c = client
        r = client.post("/api/v1/auth/login", json={"username": username, "password": DEMO_PASSWORD})
        assert r.status_code == 200, r.text
        self.user = r.json()["user"]
        self.h = {"Authorization": f"Bearer {r.json()['token']}"}

    def get(self, path, headers=None, **kw):
        return self.c.get("/api/v1" + path, headers={**self.h, **(headers or {})}, **kw)

    def post(self, path, json=None, headers=None, **kw):
        return self.c.post("/api/v1" + path, json=json, headers={**self.h, **(headers or {})}, **kw)

    def patch(self, path, json=None):
        return self.c.patch("/api/v1" + path, json=json, headers=self.h)

    def open_shift(self, opening_float=1000):
        r = self.post("/shifts", {"opening_float": opening_float})
        assert r.status_code == 201, r.text
        return r.json()

    def pay(self, lines, payments=None, customer_id=None, key=None, **extra):
        body = {"lines": lines, "customer_id": customer_id, **extra}
        if payments is None:
            quote = self.post("/sales/quote", {"lines": lines, "bill_discount_pct": extra.get("bill_discount_pct", 0)})
            assert quote.status_code == 200, quote.text
            payments = [{"method": "CASH", "amount": quote.json()["grand_total"]}]
        body["payments"] = payments
        return self.post("/sales", body, headers={"Idempotency-Key": str(key or uuid.uuid4())})


@pytest.fixture()
def login(client):
    return lambda username: Api(client, username)


@pytest.fixture()
def product(sql):
    def find(sku):
        return sql("SELECT p.*, i.qty_on_hand FROM product p JOIN inventory i USING (product_id) "
                   "JOIN outlet o USING (outlet_id) WHERE p.sku = :s AND o.code = 'MAIN'", s=sku)[0]

    return find


PIN = MANAGER_PIN
