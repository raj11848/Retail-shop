"""Create the schema and load demo data.

    python -m scripts.init_db            # schema + demo data into DATABASE_URL
    python -m scripts.init_db --reset    # drop everything first (development only)
    python -m scripts.init_db --reset --history 0   # no simulated sales history

Demo accounts (development only) are listed in SEED_USERS below and in the README.
"""
import argparse
import json
import pathlib
import random
import sys
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import create_engine, text

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from app import config  # noqa: E402
from app.security import hash_secret  # noqa: E402

SCHEMA = pathlib.Path(__file__).resolve().parents[1] / "db" / "schema.sql"

DEMO_PASSWORD = "Passw0rd!"  # development seed only
MANAGER_PIN = "123456"  # development seed only

OUTLETS = [
    ("MAIN", "Main Street Store", "12 Main Street", "Asia/Kolkata"),
    ("MALL", "City Mall Kiosk", "Unit 4, City Mall", "Asia/Kolkata"),
]

# username, name, role, outlet code, discount limit %, has PIN
SEED_USERS = [
    ("admin", "Owner Admin", "ADMIN", None, 100, True),
    ("manager", "Maya Manager", "MANAGER", "MAIN", 30, True),
    ("cashier", "Chris Cashier", "CASHIER", "MAIN", 5, False),
    ("clerk", "Kim Clerk", "CLERK", "MAIN", 0, False),
    ("mall.manager", "Mall Manager", "MANAGER", "MALL", 30, True),
    ("mall.cashier", "Mall Cashier", "CASHIER", "MALL", 5, False),
]

CATEGORIES = ["Groceries", "Beverages", "Dairy", "Snacks", "Personal Care", "Household", "Stationery"]

SUPPLIERS = [
    ("FreshFarm Distributors", "+91 98000 00001", "orders@freshfarm.example", 15),
    ("Metro Wholesale", "+91 98000 00002", "sales@metro.example", 30),
    ("CleanHome Supplies", "+91 98000 00003", "hello@cleanhome.example", 45),
]

# sku, barcode, name, category, brand, unit, cost, price, tax %, batch tracked, opening qty, reorder level, reorder qty
PRODUCTS = [
    ("GRO-001", "8901000000011", "Basmati Rice 5 kg", "Groceries", "Golden Grain", "bag", 420, 549, 5, False, 40, 10, 30),
    ("GRO-002", "8901000000028", "Whole Wheat Atta 10 kg", "Groceries", "Farmers Pride", "bag", 380, 465, 5, False, 25, 8, 20),
    ("GRO-003", "8901000000035", "Toor Dal 1 kg", "Groceries", "Golden Grain", "pack", 118, 149, 5, False, 60, 15, 40),
    ("GRO-004", "8901000000042", "Sunflower Oil 1 L", "Groceries", "SunPure", "bottle", 132, 165, 5, False, 48, 12, 36),
    ("GRO-005", "8901000000059", "Sugar 1 kg", "Groceries", "Sweet Co", "pack", 38, 48, 5, False, 80, 20, 60),
    ("GRO-006", "8901000000066", "Iodised Salt 1 kg", "Groceries", "Sea Crystal", "pack", 18, 25, 0, False, 6, 15, 50),
    ("BEV-001", "8901000000073", "Assam Tea 500 g", "Beverages", "Hill Leaf", "pack", 210, 265, 5, False, 30, 10, 24),
    ("BEV-002", "8901000000080", "Instant Coffee 100 g", "Beverages", "Brew House", "jar", 260, 335, 18, False, 22, 8, 20),
    ("BEV-003", "8901000000097", "Orange Juice 1 L", "Beverages", "Citrus Fresh", "carton", 85, 120, 12, True, 18, 10, 24),
    ("BEV-004", "8901000000103", "Mineral Water 1 L", "Beverages", "Pure Spring", "bottle", 12, 20, 18, False, 120, 40, 120),
    ("BEV-005", "8901000000110", "Cola 750 ml", "Beverages", "Fizz", "bottle", 28, 40, 28, False, 4, 24, 48),
    ("DAI-001", "8901000000127", "Full Cream Milk 1 L", "Dairy", "Morning Dairy", "pouch", 58, 68, 0, True, 36, 20, 50),
    ("DAI-002", "8901000000134", "Paneer 200 g", "Dairy", "Morning Dairy", "pack", 72, 95, 5, True, 15, 10, 20),
    ("DAI-003", "8901000000141", "Butter 100 g", "Dairy", "Creamy", "pack", 48, 58, 12, True, 24, 10, 24),
    ("DAI-004", "8901000000158", "Curd 400 g", "Dairy", "Morning Dairy", "cup", 32, 45, 5, True, 20, 12, 30),
    ("SNK-001", "8901000000165", "Salted Potato Chips 150 g", "Snacks", "Crunchy", "pack", 32, 50, 12, False, 50, 15, 40),
    ("SNK-002", "8901000000172", "Chocolate Bar 50 g", "Snacks", "Cocoa Joy", "bar", 28, 45, 18, False, 70, 20, 60),
    ("SNK-003", "8901000000189", "Digestive Biscuits 250 g", "Snacks", "Oat Bake", "pack", 42, 60, 18, False, 45, 15, 40),
    ("SNK-004", "8901000000196", "Roasted Peanuts 200 g", "Snacks", "Nutty", "pack", 38, 55, 12, False, 0, 10, 30),
    ("PC-001", "8901000000202", "Bath Soap 100 g (4 pack)", "Personal Care", "Pure Glow", "pack", 120, 160, 18, False, 30, 10, 24),
    ("PC-002", "8901000000219", "Toothpaste 150 g", "Personal Care", "SmileWhite", "tube", 72, 99, 18, False, 40, 12, 36),
    ("PC-003", "8901000000226", "Shampoo 340 ml", "Personal Care", "SilkHair", "bottle", 190, 260, 18, False, 18, 6, 18),
    ("HH-001", "8901000000233", "Dishwash Liquid 500 ml", "Household", "CleanHome", "bottle", 85, 115, 18, False, 28, 10, 24),
    ("HH-002", "8901000000240", "Laundry Detergent 1 kg", "Household", "CleanHome", "pack", 140, 189, 18, False, 26, 8, 20),
    ("HH-003", "8901000000257", "Floor Cleaner 1 L", "Household", "CleanHome", "bottle", 110, 155, 18, False, 3, 8, 20),
    ("ST-001", "8901000000264", "Ball Pen (10 pack)", "Stationery", "WriteWell", "pack", 45, 70, 12, False, 35, 10, 30),
    ("ST-002", "8901000000271", "Notebook A4 200 pages", "Stationery", "WriteWell", "piece", 55, 85, 12, False, 40, 10, 30),
    ("ST-003", "8901000000288", "Sticky Notes", "Stationery", "WriteWell", "pad", 25, 40, 12, False, 0, 5, 20),
]

CUSTOMERS = [
    ("9876500001", "Asha Rao", "asha@example.com", 120, 0),
    ("9876500002", "Vikram Singh", None, 45, 150),
    ("9876500003", "Neha Kapoor", "neha@example.com", 0, 0),
]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--reset", action="store_true", help="drop all tables first")
    ap.add_argument("--schema-only", action="store_true")
    ap.add_argument("--history", type=int, default=30, help="days of simulated past trading (0 for none)")
    ap.add_argument("--url", default=config.DATABASE_URL)
    args = ap.parse_args()

    engine = create_engine(args.url)
    create_schema(engine, reset=args.reset)
    if not args.schema_only:
        with engine.begin() as conn:
            seed(conn, history_days=args.history)
    print("Database ready:", engine.url.render_as_string(hide_password=True))


def create_schema(engine, reset: bool = False) -> None:
    with engine.begin() as conn:
        raw = conn.connection.driver_connection  # raw psycopg: no placeholder parsing of '%' in the DDL
        if reset:
            raw.execute("DROP SCHEMA public CASCADE")
            raw.execute("CREATE SCHEMA public")
        raw.execute(SCHEMA.read_text())


def seed(conn, history_days: int = 0, password: str = DEMO_PASSWORD, manager_pin: str = MANAGER_PIN) -> None:
    """Demo data. With history_days > 0, also simulates that many days of closed trading
    (bills, payments, stock movements, shifts, day closes) so dashboards and reports have data.
    The stock ledger stays reconciled: opening stock is dated before the history and covers it."""
    def q(sql, **p):
        return conn.execute(text(sql), p)

    outlet_ids = {}
    for code, name, addr, tz in OUTLETS:
        outlet_ids[code] = q("INSERT INTO outlet (code, name, address, timezone, tax_reg_no) "
                             "VALUES (:c, :n, :a, :tz, :t) RETURNING outlet_id",
                             c=code, n=name, a=addr, tz=tz, t=f"TAX-{code}-0001").scalar()
    pw = hash_secret(password)
    pin = hash_secret(manager_pin)
    user_ids = {}
    for username, name, role, outlet, limit, has_pin in SEED_USERS:
        user_ids[username] = q(
            "INSERT INTO app_user (outlet_id, name, username, password_hash, pin_hash, role, discount_limit_pct) "
            "VALUES (:o, :n, :u, :pw, :pin, :r, :d) RETURNING user_id",
            o=outlet_ids.get(outlet), n=name, u=username, pw=pw, pin=pin if has_pin else None, r=role, d=limit,
        ).scalar()
    cats = {c: q("INSERT INTO category (name) VALUES (:n) RETURNING category_id", n=c).scalar() for c in CATEGORIES}
    for name, phone, email, terms in SUPPLIERS:
        q("INSERT INTO supplier (name, phone, email, payment_terms_days) VALUES (:n, :p, :e, :t)",
          n=name, p=phone, e=email, t=terms)

    admin = user_ids["admin"]
    products = []
    for (sku, bc, name, cat, brand, unit, cost, price, tax, batch, qty, lvl, rq) in PRODUCTS:
        pid = q(
            "INSERT INTO product (sku, barcode, name, category_id, brand, unit, cost_price, selling_price, tax_rate, "
            "is_batch_tracked) VALUES (:s, :b, :n, :c, :br, :u, :cp, :sp, :t, :bt) RETURNING product_id",
            s=sku, b=bc, n=name, c=cats[cat], br=brand, u=unit, cp=cost, sp=price, t=tax, bt=batch,
        ).scalar()
        products.append({"product_id": pid, "cost": Decimal(cost), "price": Decimal(price), "tax": Decimal(tax),
                         "batch": batch, "qty": qty, "lvl": lvl, "rq": rq, "cat": cat})

    customer_ids = []
    extra = [] if not history_days else [(f"98765{10000 + i}", n, None, 0, 0) for i, n in enumerate(EXTRA_CUSTOMERS)]
    for phone, name, email, pts, credit in CUSTOMERS + extra:
        cid = q("INSERT INTO customer (phone, name, email, loyalty_points, store_credit) "
                "VALUES (:p, :n, :e, :pts, :c) RETURNING customer_id",
                p=phone, n=name, e=email, pts=pts, c=credit).scalar()
        customer_ids.append(cid)
        if pts:
            q("INSERT INTO loyalty_ledger (customer_id, points_change) VALUES (:c, :p)", c=cid, p=pts)

    plan = plan_history(history_days, outlet_ids, products, customer_ids) if history_days else []
    sold = {}
    for bill in plan:
        for line in bill["lines"]:
            key = (bill["outlet_id"], line["product_id"])
            sold[key] = sold.get(key, Decimal(0)) + line["qty"]

    opening_day = "CURRENT_DATE - :back"
    for pr in products:
        for code, oid in outlet_ids.items():
            target = Decimal(pr["qty"]) if code == "MAIN" else Decimal(pr["qty"] // 2)
            opening = target + sold.get((oid, pr["product_id"]), Decimal(0))
            q("INSERT INTO inventory (outlet_id, product_id, qty_on_hand, reorder_level, reorder_qty) "
              "VALUES (:o, :p, :q, :l, :r)", o=oid, p=pr["product_id"], q=target,
              l=pr["lvl"] if code == "MAIN" else pr["lvl"] // 2, r=pr["rq"])
            if opening > 0:
                batch_id = None
                if pr["batch"] and target > 0:
                    batch_id = q("INSERT INTO product_batch (product_id, outlet_id, batch_no, expiry_date, qty) "
                                 "VALUES (:p, :o, 'OPEN-1', CURRENT_DATE + 10, :q) RETURNING batch_id",
                                 p=pr["product_id"], o=oid, q=target).scalar()
                q("INSERT INTO stock_movement (outlet_id, product_id, batch_id, qty_change, movement_type, ref_type, "
                  f"ref_id, unit_cost, business_date, created_by) VALUES (:o, :p, :b, :q, 'OPENING', 'opening', 0, :c, "
                  f"{opening_day}, :u)",
                  o=oid, p=pr["product_id"], b=batch_id, q=opening, c=pr["cost"], u=admin,
                  back=history_days + 1 if history_days else 0)

    if plan:
        write_history(conn, plan, outlet_ids, user_ids)


EXTRA_CUSTOMERS = [
    "Rohan Mehta", "Priya Nair", "Arjun Das", "Kavya Iyer", "Sameer Khan", "Ananya Gupta", "Rahul Verma",
    "Meera Joshi", "Karan Malhotra", "Divya Pillai", "Aditya Rao", "Sneha Kulkarni", "Imran Sheikh",
    "Pooja Reddy", "Nikhil Bansal", "Ritu Sharma", "Varun Chopra", "Lakshmi Menon", "Farhan Ali", "Tanvi Shah",
]

HOUR_WEIGHTS = {8: 2, 9: 4, 10: 6, 11: 9, 12: 10, 13: 8, 14: 5, 15: 5, 16: 6, 17: 9, 18: 12, 19: 11, 20: 8, 21: 4}
CAT_WEIGHTS = {"Groceries": 10, "Beverages": 8, "Dairy": 9, "Snacks": 8, "Personal Care": 4, "Household": 4,
               "Stationery": 2}


def _line_amounts(price: Decimal, tax: Decimal, qty: Decimal, disc_pct: Decimal):
    cent = Decimal("0.01")
    gross = (qty * price).quantize(cent, rounding=ROUND_HALF_UP)
    discount = (gross * disc_pct / 100).quantize(cent, rounding=ROUND_HALF_UP)
    taxed = ((gross - discount) * tax / 100).quantize(cent, rounding=ROUND_HALF_UP)
    return gross, discount, taxed, gross - discount + taxed


def plan_history(days, outlet_ids, products, customer_ids):
    """A deterministic simulation: busier weekends, lunch and evening peaks, slow growth."""
    rnd = random.Random(42)
    today = date.today()
    weights = [CAT_WEIGHTS[p["cat"]] for p in products]
    bills = []
    for code, oid in outlet_ids.items():
        base = 30 if code == "MAIN" else 16
        now_hour = datetime.now(ZoneInfo(dict((c, t) for c, _, _, t in OUTLETS)[code])).hour
        for back in range(days, -1, -1):
            d = today - timedelta(days=back)
            # Today: only the hours already past, so the day is still open.
            hours = {h: w for h, w in HOUR_WEIGHTS.items() if back > 0 or h < now_hour}
            if not hours:
                continue
            share = sum(hours.values()) / sum(HOUR_WEIGHTS.values())
            factor = (1.35 if d.weekday() >= 5 else 1.0) * (0.85 + 0.3 * (days - back) / days)
            n = max(1, int(base * factor * share * rnd.uniform(0.8, 1.2)))
            for _ in range(n):
                hour = rnd.choices(list(hours), weights=list(hours.values()))[0]
                picks = {}
                for pr in rnd.choices(products, weights=weights, k=rnd.choice([1, 1, 2, 2, 3, 3, 4, 5])):
                    picks[pr["product_id"]] = (pr, picks.get(pr["product_id"], (pr, 0))[1] + rnd.choice([1, 1, 1, 2, 3]))
                disc = Decimal(5) if rnd.random() < 0.08 else Decimal(0)
                bills.append({
                    "outlet_id": oid, "code": code, "day": d,
                    "ts": datetime(d.year, d.month, d.day, hour, rnd.randint(0, 59), rnd.randint(0, 59)),
                    "customer_id": rnd.choice(customer_ids) if rnd.random() < 0.4 else None,
                    "method": rnd.choices(["CASH", "UPI", "CARD"], weights=[45, 33, 22])[0],
                    "lines": [{"product_id": pr["product_id"], "qty": Decimal(qn), "price": pr["price"], "tax": pr["tax"],
                               "cost": pr["cost"], "disc": disc} for pr, qn in picks.values()],
                })
    bills.sort(key=lambda b: (b["outlet_id"], b["ts"]))
    return bills


def write_history(conn, plan, outlet_ids, user_ids):
    def q(sql, **p):
        return conn.execute(text(sql), p)

    tz = {oid: t for (code, _, _, t), oid in zip(OUTLETS, outlet_ids.values())}
    cashier = {outlet_ids["MAIN"]: user_ids["cashier"], outlet_ids["MALL"]: user_ids["mall.cashier"]}
    closer = {outlet_ids["MAIN"]: user_ids["manager"], outlet_ids["MALL"]: user_ids["mall.manager"]}
    by_day = {}
    for b in plan:
        by_day.setdefault((b["outlet_id"], b["day"]), []).append(b)
    bill_no = {oid: 0 for oid in outlet_ids.values()}
    for (oid, d), day_bills in sorted(by_day.items(), key=lambda kv: (kv[0][1], kv[0][0])):
        uid = cashier[oid]
        opened = datetime(d.year, d.month, d.day, 7, 45)
        shift_id = q("INSERT INTO shift (outlet_id, user_id, opening_float, opened_at) "
                     "VALUES (:o, :u, 1000, CAST(:ts AS timestamp) AT TIME ZONE :tz) RETURNING shift_id",
                     o=oid, u=uid, ts=opened, tz=tz[oid]).scalar()
        cash = Decimal(0)
        totals = {"bills": 0, "gross": Decimal(0), "discounts": Decimal(0), "tax": Decimal(0), "total": Decimal(0)}
        methods = {}
        items, moves, pays = [], [], []
        for b in day_bills:
            bill_no[oid] += 1
            sub = disc = tax = Decimal(0)
            lines = []
            for n, l in enumerate(b["lines"], start=1):
                g, dsc, t, lt = _line_amounts(l["price"], l["tax"], l["qty"], l["disc"])
                sub, disc, tax = sub + g, disc + dsc, tax + t
                lines.append((n, l, dsc, t, lt))
            grand = sub - disc + tax
            sale_id = q(
                "INSERT INTO sale (outlet_id, bill_no, shift_id, customer_id, status, business_date, subtotal, "
                "discount_total, tax_total, grand_total, created_by, created_at) VALUES (:o, :b, :sh, :c, 'COMPLETED', "
                ":d, :st, :dt, :tt, :gt, :u, CAST(:ts AS timestamp) AT TIME ZONE :tz) RETURNING sale_id",
                o=oid, b=bill_no[oid], sh=shift_id, c=b["customer_id"], d=d, st=sub, dt=disc, tt=tax, gt=grand,
                u=uid, ts=b["ts"], tz=tz[oid]).scalar()
            for n, l, dsc, t, lt in lines:
                items.append({"s": sale_id, "n": n, "p": l["product_id"], "q": l["qty"], "up": l["price"],
                              "uc": l["cost"], "d": dsc, "tr": l["tax"], "ta": t, "lt": lt})
                moves.append({"o": oid, "p": l["product_id"], "q": -l["qty"], "ri": sale_id, "c": l["cost"],
                              "d": d, "u": uid, "ts": b["ts"], "tz": tz[oid]})
            pays.append({"s": sale_id, "m": b["method"], "a": grand,
                         "r": None if b["method"] == "CASH" else f"TXN{sale_id:06d}"})
            if b["method"] == "CASH":
                cash += grand
            methods[b["method"]] = methods.get(b["method"], Decimal(0)) + grand
            totals["bills"] += 1
            totals["gross"] += sub
            totals["discounts"] += disc
            totals["tax"] += tax
            totals["total"] += grand
        conn.execute(text("INSERT INTO sale_item (sale_id, line_no, product_id, qty, unit_price, unit_cost, discount, "
                          "tax_rate, tax_amount, line_total) VALUES (:s, :n, :p, :q, :up, :uc, :d, :tr, :ta, :lt)"), items)
        conn.execute(text("INSERT INTO payment (sale_id, method, amount, reference) VALUES (:s, :m, :a, :r)"), pays)
        conn.execute(text("INSERT INTO stock_movement (outlet_id, product_id, qty_change, movement_type, ref_type, "
                          "ref_id, unit_cost, business_date, created_by, created_at) VALUES (:o, :p, :q, 'SALE', 'sale', "
                          ":ri, :c, :d, :u, CAST(:ts AS timestamp) AT TIME ZONE :tz)"), moves)
        expected = Decimal(1000) + cash
        is_today = d == date.today()
        closed_at = max(b["ts"] for b in day_bills) + timedelta(minutes=2) if is_today else \
            datetime(d.year, d.month, d.day, 21, 50)
        q("UPDATE shift SET closed_at = CAST(:ts AS timestamp) AT TIME ZONE :tz, expected_cash = :e, counted_cash = :c "
          "WHERE shift_id = :id", ts=closed_at, tz=tz[oid], e=expected,
          c=expected - (Decimal(10) if bill_no[oid] % 7 == 0 else 0), id=shift_id)
        if is_today:
            continue  # today's day stays open for the manager to close
        totals.update({"business_date": str(d), "refunds": "0", "net": str(totals["total"]),
                       "by_method": [{"method": m, "amount": str(a)} for m, a in methods.items()]})
        q("INSERT INTO day_close (outlet_id, business_date, closed_by, closed_at, totals) "
          "VALUES (:o, :d, :u, CAST(:ts AS timestamp) AT TIME ZONE :tz, CAST(:t AS JSONB))",
          o=oid, d=d, u=closer[oid], ts=datetime(d.year, d.month, d.day, 22, 5), tz=tz[oid],
          t=json.dumps(totals, default=str))
    for oid, n in bill_no.items():
        q("UPDATE outlet SET last_bill_no = :n WHERE outlet_id = :o", n=n, o=oid)


if __name__ == "__main__":
    main()
