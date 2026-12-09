"""Runs before the server starts on each deploy (see the Dockerfile).

- If the database already has the schema, it does nothing: redeploys never touch existing data.
- On an empty database it creates the schema, then loads ONE of:
    * demo data (SEED_DEMO=true), with the password and manager PIN you set in
      DEMO_PASSWORD / DEMO_PIN, never the development defaults; or
    * a single admin account from ADMIN_USERNAME / ADMIN_PASSWORD (and optional ADMIN_PIN),
      for a real shop that starts empty. Sign in as that admin and add outlets, staff and products.

Environment:
  DATABASE_URL       required
  SEED_DEMO          "true" to load demo data (default "false")
  DEMO_PASSWORD      password for every demo user, at least 10 characters (required with SEED_DEMO)
  DEMO_PIN           6-digit manager override PIN (required with SEED_DEMO)
  DEMO_HISTORY_DAYS  days of simulated past sales (default 30)
  ADMIN_USERNAME     default "admin" (without SEED_DEMO)
  ADMIN_PASSWORD     at least 10 characters (required without SEED_DEMO)
  ADMIN_PIN          optional 6-digit override PIN
"""
import os
import pathlib
import re
import sys

from sqlalchemy import create_engine, text

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from app import config  # noqa: E402
from app.security import hash_secret  # noqa: E402
from scripts.init_db import create_schema, seed  # noqa: E402


def fail(msg: str) -> None:
    print(f"deploy: {msg}", file=sys.stderr)
    sys.exit(1)


LOCK_KEY = 0x5245_5441_494C  # any fixed number; serialises concurrent starts


def describe(c) -> str:
    """One line that tells you, from the host's logs, whether a restart found the same database."""
    r = c.execute(text(
        "SELECT current_database() AS db, (SELECT min(created_at) FROM outlet) AS since, "
        "(SELECT count(*) FROM sale) AS sales, (SELECT count(*) FROM customer) AS customers, "
        "(SELECT max(created_at) FROM sale) AS last_sale"
    )).one()
    return (f"database '{r.db}' created {r.since:%Y-%m-%d %H:%M %Z}, {r.sales} bills, "
            f"{r.customers} customers, last bill {r.last_sale or 'none'}")


def main() -> None:
    engine = create_engine(config.DATABASE_URL, pool_pre_ping=True)
    with engine.connect() as lock:
        # Two instances can start at once (zero-downtime deploys); only one may create the schema.
        lock.execute(text("SELECT pg_advisory_lock(:k)"), {"k": LOCK_KEY})
        try:
            run(engine)
        finally:
            lock.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": LOCK_KEY})


def run(engine) -> None:
    with engine.connect() as c:
        if c.execute(text("SELECT to_regclass('public.outlet')")).scalar():
            print(f"deploy: schema already present, leaving data as it is ({describe(c)})")
            return

    demo = os.environ.get("SEED_DEMO", "false").strip().lower() == "true"
    if demo:
        password, pin = os.environ.get("DEMO_PASSWORD", ""), os.environ.get("DEMO_PIN", "")
        if len(password) < 10:
            fail("SEED_DEMO=true needs DEMO_PASSWORD of at least 10 characters")
        if not re.fullmatch(r"\d{6}", pin):
            fail("SEED_DEMO=true needs DEMO_PIN of exactly 6 digits")
    else:
        username = os.environ.get("ADMIN_USERNAME", "admin").strip().lower()
        password, pin = os.environ.get("ADMIN_PASSWORD", ""), os.environ.get("ADMIN_PIN", "")
        if len(password) < 10:
            fail("Set ADMIN_PASSWORD (at least 10 characters), or SEED_DEMO=true with DEMO_PASSWORD and DEMO_PIN")
        if pin and not re.fullmatch(r"\d{6}", pin):
            fail("ADMIN_PIN must be exactly 6 digits")

    print("deploy: empty database, creating schema")
    create_schema(engine)
    with engine.begin() as conn:
        if demo:
            days = int(os.environ.get("DEMO_HISTORY_DAYS", "30"))
            seed(conn, history_days=days, password=password, manager_pin=pin)
            print(f"deploy: demo data loaded with {days} days of history")
        else:
            conn.execute(
                text("INSERT INTO app_user (name, username, password_hash, pin_hash, role, discount_limit_pct) "
                     "VALUES ('Administrator', :u, :pw, :pin, 'ADMIN', 100)"),
                {"u": username, "pw": hash_secret(password), "pin": hash_secret(pin) if pin else None},
            )
            print(f"deploy: created admin account '{username}'")
    with engine.connect() as c:
        print(f"deploy: ready ({describe(c)})")


if __name__ == "__main__":
    main()
