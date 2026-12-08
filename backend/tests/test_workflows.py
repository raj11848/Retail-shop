"""Tests for the workflows and integrity rules in the design doc."""
import threading
import uuid
from decimal import Decimal

import pytest
from sqlalchemy.exc import DBAPIError

from .conftest import PIN


def D(x):
    return Decimal(str(x))


# ---------------------------------------------------------------- access control
def test_login_and_roles(client, login):
    r = client.post("/api/v1/auth/login", json={"username": "cashier", "password": "wrong-pass"})
    assert r.status_code == 401
    cashier = login("cashier")
    assert cashier.get("/users").status_code == 403
    assert cashier.get("/reports/daily-sales").status_code == 403
    assert login("manager").get("/reports/daily-sales").status_code == 200
    assert client.get("/api/v1/products").status_code == 401


def test_admin_must_pick_outlet(login):
    admin = login("admin")
    assert admin.get("/inventory").status_code == 400
    mall = [o for o in admin.get("/outlets").json() if o["code"] == "MALL"][0]
    r = admin.get("/inventory", headers={**admin.h, "X-Outlet-Id": str(mall["outlet_id"])})
    assert r.status_code == 200 and len(r.json()) == 28


def test_cashier_sees_masked_phone(login):
    assert login("cashier").get("/customers", params={"q": "Asha"}).json()[0]["phone"].endswith("0001")
    assert "•" in login("cashier").get("/customers", params={"q": "Asha"}).json()[0]["phone"]
    assert login("manager").get("/customers", params={"q": "Asha"}).json()[0]["phone"] == "9876500001"


# ---------------------------------------------------------------- checkout
def test_checkout_updates_stock_ledger_and_totals(login, product, sql):
    cashier = login("cashier")
    cashier.open_shift()
    rice = product("GRO-001")  # 549.00 at 5% tax
    r = cashier.pay([{"product_id": rice["product_id"], "qty": 2}])
    assert r.status_code == 201, r.text
    sale = r.json()
    assert sale["bill_no"] == 1
    assert D(sale["subtotal"]) == D("1098.00")
    assert D(sale["tax_total"]) == D("54.90")
    assert D(sale["grand_total"]) == D("1152.90")
    assert product("GRO-001")["qty_on_hand"] == rice["qty_on_hand"] - 2
    mv = sql("SELECT qty_change, movement_type FROM stock_movement WHERE ref_type = 'sale' AND ref_id = :s",
             s=sale["sale_id"])
    assert mv == [{"qty_change": D("-2.000"), "movement_type": "SALE"}]
    # Second bill gets the next number
    assert cashier.pay([{"product_id": rice["product_id"], "qty": 1}]).json()["bill_no"] == 2


def test_payment_must_equal_total(login, product):
    cashier = login("cashier")
    cashier.open_shift()
    pid = product("GRO-005")["product_id"]
    r = cashier.pay([{"product_id": pid, "qty": 1}], payments=[{"method": "CASH", "amount": 10}])
    assert r.status_code == 400
    assert "Payments total" in r.json()["detail"]


def test_needs_open_shift(login, product):
    r = login("cashier").pay([{"product_id": product("GRO-005")["product_id"], "qty": 1}],
                             payments=[{"method": "CASH", "amount": "50.40"}])
    assert r.status_code == 409


def test_short_stock_rolls_back_everything(login, product, sql):
    cashier = login("cashier")
    cashier.open_shift()
    salt, sugar = product("GRO-006"), product("GRO-005")  # salt has 6 on hand
    r = cashier.pay([{"product_id": sugar["product_id"], "qty": 1}, {"product_id": salt["product_id"], "qty": 7}],
                    payments=[{"method": "CASH", "amount": 1}])
    # payments are checked before stock; send the right amount to reach the stock check
    quote = cashier.post("/sales/quote", {"lines": [{"product_id": sugar["product_id"], "qty": 1},
                                                    {"product_id": salt["product_id"], "qty": 7}]}).json()
    r = cashier.pay([{"product_id": sugar["product_id"], "qty": 1}, {"product_id": salt["product_id"], "qty": 7}],
                    payments=[{"method": "CASH", "amount": quote["grand_total"]}])
    assert r.status_code == 409
    assert [s["name"] for s in r.json()["detail"]["short"]] == ["Iodised Salt 1 kg"]
    assert product("GRO-005")["qty_on_hand"] == sugar["qty_on_hand"]  # sugar untouched
    assert sql("SELECT COUNT(*) AS n FROM sale WHERE status = 'COMPLETED'")[0]["n"] == 0
    # The bill number was rolled back too: the next sale is still bill 1 (gap-free).
    ok = cashier.pay([{"product_id": sugar["product_id"], "qty": 1}])
    assert ok.json()["bill_no"] == 1


def test_idempotent_checkout(login, product, sql):
    cashier = login("cashier")
    cashier.open_shift()
    pid = product("GRO-005")["product_id"]
    key = uuid.uuid4()
    first = cashier.pay([{"product_id": pid, "qty": 1}], key=key)
    again = cashier.pay([{"product_id": pid, "qty": 1}], key=key)
    assert first.status_code == 201 and again.status_code == 201
    assert again.json()["replayed"] is True
    assert again.json()["sale_id"] == first.json()["sale_id"]
    assert sql("SELECT COUNT(*) AS n FROM sale")[0]["n"] == 1


def test_two_tills_cannot_both_sell_the_last_unit(login, product, sql):
    """The concurrency rule: a conditional decrement under row locks."""
    cashier, manager = login("cashier"), login("manager")
    cashier.open_shift()
    manager.open_shift()
    pid = product("SNK-001")["product_id"]
    sql("UPDATE inventory SET qty_on_hand = 1 WHERE product_id = :p", p=pid)  # test setup only
    quote = cashier.post("/sales/quote", {"lines": [{"product_id": pid, "qty": 1}]}).json()
    results = []
    barrier = threading.Barrier(2)

    def sell(api):
        barrier.wait()
        results.append(api.pay([{"product_id": pid, "qty": 1}],
                               payments=[{"method": "CASH", "amount": quote["grand_total"]}]).status_code)

    threads = [threading.Thread(target=sell, args=(a,)) for a in (cashier, manager)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert sorted(results) == [201, 409]
    assert product("SNK-001")["qty_on_hand"] == 0


def test_discount_over_limit_needs_manager_pin(login, product, sql):
    cashier = login("cashier")  # limit 5%
    cashier.open_shift()
    pid = product("GRO-001")["product_id"]
    lines = [{"product_id": pid, "qty": 1, "discount_pct": 10}]
    quote = cashier.post("/sales/quote", {"lines": lines}).json()
    assert quote["needs_override"] is True
    pay = [{"method": "CASH", "amount": quote["grand_total"]}]
    assert cashier.pay(lines, payments=pay).status_code == 403
    assert cashier.pay(lines, payments=pay, override_pin="000000").status_code == 403
    r = cashier.pay(lines, payments=pay, override_pin=PIN)
    assert r.status_code == 201
    # Any manager of this outlet, or an admin, whose own PIN matches (demo data shares one PIN)
    assert r.json()["approved_by"] in (login("manager").user["user_id"], login("admin").user["user_id"])
    assert sql("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'DISCOUNT_OVERRIDE'")[0]["n"] == 1


def test_loyalty_earn_and_redeem(login, product, sql):
    cashier = login("cashier")
    cashier.open_shift()
    asha = cashier.get("/customers", params={"q": "Asha"}).json()[0]  # 120 points
    pid = product("GRO-001")["product_id"]
    quote = cashier.post("/sales/quote", {"lines": [{"product_id": pid, "qty": 1}]}).json()  # 576.45
    total = D(quote["grand_total"])
    r = cashier.pay([{"product_id": pid, "qty": 1}], customer_id=asha["customer_id"],
                    payments=[{"method": "POINTS", "amount": 100}, {"method": "CASH", "amount": str(total - 100)}])
    assert r.status_code == 201, r.text
    assert r.json()["points_earned"] == 5  # 1 point per 100
    pts = sql("SELECT loyalty_points FROM customer WHERE customer_id = :c", c=asha["customer_id"])[0]
    assert pts["loyalty_points"] == 120 - 100 + 5


# ---------------------------------------------------------------- hold / resume
def test_hold_and_resume(login, product, sql):
    cashier = login("cashier")
    cashier.open_shift()
    pid = product("GRO-003")["product_id"]
    held = cashier.post("/sales/hold", {"lines": [{"product_id": pid, "qty": 3}]}).json()
    assert product("GRO-003")["qty_on_hand"] == 60  # no stock effect
    assert len(cashier.get("/sales/held").json()) == 1
    cart = cashier.post(f"/sales/{held['sale_id']}/resume").json()
    assert cart["lines"][0]["qty"] == "3.000" or D(cart["lines"][0]["qty"]) == 3
    assert cashier.get("/sales/held").json() == []
    assert cashier.pay(cart["lines"]).status_code == 201


# ---------------------------------------------------------------- returns
def test_return_restocks_refunds_and_blocks_over_return(login, product, sql):
    cashier = login("cashier")
    cashier.open_shift()
    vikram = cashier.get("/customers", params={"q": "Vikram"}).json()[0]
    pid = product("PC-003")["product_id"]  # shampoo 260 + 18%
    sale = cashier.pay([{"product_id": pid, "qty": 2}], customer_id=vikram["customer_id"]).json()
    line = sale["items"][0]
    before = product("PC-003")["qty_on_hand"]
    r = cashier.post("/returns", {"sale_id": sale["sale_id"], "refund_method": "CREDIT",
                                  "lines": [{"sale_item_id": line["sale_item_id"], "qty": 1}]})
    assert r.status_code == 201, r.text
    assert D(r.json()["total"]) == D(line["line_total"]) / 2
    assert product("PC-003")["qty_on_hand"] == before + 1
    credit = sql("SELECT store_credit FROM customer WHERE customer_id = :c", c=vikram["customer_id"])[0]
    assert credit["store_credit"] == D("150") + D(r.json()["total"])
    over = cashier.post("/returns", {"sale_id": sale["sale_id"], "refund_method": "CASH",
                                     "lines": [{"sale_item_id": line["sale_item_id"], "qty": 2}]})
    assert over.status_code == 400


def test_return_without_restock_keeps_stock(login, product):
    cashier = login("cashier")
    cashier.open_shift()
    pid = product("HH-001")["product_id"]
    sale = cashier.pay([{"product_id": pid, "qty": 1}]).json()
    before = product("HH-001")["qty_on_hand"]
    cashier.post("/returns", {"sale_id": sale["sale_id"], "refund_method": "CASH",
                              "lines": [{"sale_item_id": sale["items"][0]["sale_item_id"], "qty": 1, "restock": False}]})
    assert product("HH-001")["qty_on_hand"] == before


# ---------------------------------------------------------------- batches
def test_batch_tracked_sale_draws_earliest_expiry_first(login, product, sql):
    clerk, cashier = login("clerk"), login("cashier")
    milk = product("DAI-001")  # 36 on hand in batch OPEN-1, expires in 10 days
    r = clerk.post("/goods-receipts", {"supplier_id": 1, "lines": [
        {"product_id": milk["product_id"], "qty": 10, "unit_cost": 58, "batch_no": "B-EARLY",
         "expiry_date": "2020-01-01"}]})
    assert r.status_code == 201, r.text
    cashier.open_shift()
    cashier.pay([{"product_id": milk["product_id"], "qty": 12}])
    batches = {b["batch_no"]: b["qty"] for b in sql(
        "SELECT batch_no, qty FROM product_batch WHERE product_id = :p AND outlet_id = 1", p=milk["product_id"])}
    assert batches == {"B-EARLY": D("0.000"), "OPEN-1": D("34.000")}


# ---------------------------------------------------------------- receiving
def test_purchase_order_receiving_and_average_cost(login, product, sql):
    clerk = login("clerk")
    tea = product("BEV-007") if False else product("BEV-001")  # 30 @ 210 at MAIN, 15 at MALL
    po = clerk.post("/purchase-orders", {"supplier_id": 2, "send": True, "lines": [
        {"product_id": tea["product_id"], "qty_ordered": 20, "unit_cost": 240}]}).json()
    r = clerk.post("/goods-receipts", {"po_id": po["po_id"], "supplier_invoice_no": "INV-9", "lines": [
        {"product_id": tea["product_id"], "qty": 15, "unit_cost": 240}]})
    assert r.json()["po_status"] == "PARTIAL"
    # (45 units @ 210 + 15 @ 240) / 60 = 217.50
    assert product("BEV-001")["cost_price"] == D("217.50")
    assert product("BEV-001")["qty_on_hand"] == 45
    r = clerk.post("/goods-receipts", {"po_id": po["po_id"], "lines": [
        {"product_id": tea["product_id"], "qty": 5, "unit_cost": 240}]})
    assert r.json()["po_status"] == "CLOSED"
    assert clerk.post("/goods-receipts", {"po_id": po["po_id"], "lines": [
        {"product_id": tea["product_id"], "qty": 1, "unit_cost": 240}]}).status_code == 409


# ---------------------------------------------------------------- counts and transfers
def test_stock_count_variance_needs_approval(login, product):
    clerk = login("clerk")
    rice = product("GRO-001")  # 40 on hand
    small = clerk.post("/stock-adjustments", {"reason": "COUNT", "lines": [
        {"product_id": rice["product_id"], "counted_qty": 39}]})
    assert small.status_code == 201  # 1 unit: within threshold
    big = clerk.post("/stock-adjustments", {"reason": "COUNT", "lines": [
        {"product_id": rice["product_id"], "counted_qty": 20}]})
    assert big.status_code == 403
    ok = clerk.post("/stock-adjustments", {"reason": "COUNT", "override_pin": PIN, "lines": [
        {"product_id": rice["product_id"], "counted_qty": 20}]})
    assert ok.status_code == 201 and product("GRO-001")["qty_on_hand"] == 20


def test_transfer_between_outlets(login, sql, product):
    clerk, mall = login("clerk"), login("mall.manager")
    pid = product("ST-002")["product_id"]
    t = clerk.post("/stock-transfers", {"to_outlet_id": 2, "lines": [{"product_id": pid, "qty": 5}]}).json()
    assert product("ST-002")["qty_on_hand"] == 35
    assert clerk.post(f"/stock-transfers/{t['transfer_id']}/receive").status_code == 403
    assert mall.post(f"/stock-transfers/{t['transfer_id']}/receive").status_code == 200
    q = sql("SELECT qty_on_hand FROM inventory WHERE outlet_id = 2 AND product_id = :p", p=pid)[0]
    assert q["qty_on_hand"] == 25  # 20 opening + 5


# ---------------------------------------------------------------- shift and day close
def test_shift_close_expected_cash(login, product):
    cashier = login("cashier")
    shift = cashier.open_shift(opening_float=500)
    pid = product("GRO-005")["product_id"]  # 48 + 5% = 50.40
    cashier.pay([{"product_id": pid, "qty": 1}])
    cashier.pay([{"product_id": pid, "qty": 1}], payments=[{"method": "CARD", "amount": "50.40", "reference": "A1"}])
    r = cashier.post(f"/shifts/{shift['shift_id']}/close", {"counted_cash": 550})
    assert D(r.json()["expected_cash"]) == D("550.40")
    assert D(r.json()["variance"]) == D("-0.40")


def test_day_close_locks_the_day(login, product, sql):
    cashier, manager = login("cashier"), login("manager")
    shift = cashier.open_shift()
    pid = product("GRO-005")["product_id"]
    sale = cashier.pay([{"product_id": pid, "qty": 1}]).json()
    blocked = manager.post("/day-close", {})
    assert blocked.status_code == 409 and "Open shifts" in blocked.json()["detail"]["blockers"][0]
    cashier.post(f"/shifts/{shift['shift_id']}/close", {"counted_cash": "1050.40"})
    closed = manager.post("/day-close", {})
    assert closed.status_code == 201, closed.text
    assert D(closed.json()["total"]) == D("50.40")
    # The database refuses anything new on the closed date...
    with pytest.raises(DBAPIError):
        sql("INSERT INTO stock_movement (outlet_id, product_id, qty_change, movement_type, ref_type, ref_id, "
            "business_date, created_by) VALUES (1, :p, 1, 'ADJUSTMENT', 'test', 0, :d, 1)",
            p=pid, d=sale["business_date"])
    # ...and the next sale lands on the next business day.
    cashier.open_shift()
    nxt = cashier.pay([{"product_id": pid, "qty": 1}]).json()
    assert nxt["business_date"] > sale["business_date"]


# ---------------------------------------------------------------- database rules
def test_ledgers_and_completed_sales_are_immutable(login, product, sql):
    cashier = login("cashier")
    cashier.open_shift()
    sale = cashier.pay([{"product_id": product("GRO-005")["product_id"], "qty": 1}]).json()
    with pytest.raises(DBAPIError, match="append-only"):
        sql("UPDATE stock_movement SET qty_change = 5")
    with pytest.raises(DBAPIError, match="append-only"):
        sql("DELETE FROM audit_log")
    with pytest.raises(DBAPIError, match="cannot change"):
        sql("UPDATE sale SET grand_total = 0 WHERE sale_id = :s", s=sale["sale_id"])
    with pytest.raises(DBAPIError, match="never edited"):
        sql("UPDATE sale_item SET qty = 9")


def test_unpaid_completed_sale_rejected_by_database(client, sql):
    with pytest.raises(DBAPIError, match="paid"):
        sql("WITH sh AS (INSERT INTO shift (outlet_id, user_id) VALUES (1, 3) RETURNING shift_id) "
            "INSERT INTO sale (outlet_id, bill_no, shift_id, status, business_date, subtotal, tax_total, grand_total, "
            "created_by) SELECT 1, 99, shift_id, 'COMPLETED', CURRENT_DATE, 10, 0, 10, 3 FROM sh")


def test_reconciliation_is_clean_after_workflows(login, product):
    cashier, clerk, manager = login("cashier"), login("clerk"), login("manager")
    cashier.open_shift()
    sale = cashier.pay([{"product_id": product("GRO-001")["product_id"], "qty": 3},
                        {"product_id": product("DAI-002")["product_id"], "qty": 2}]).json()
    cashier.post("/returns", {"sale_id": sale["sale_id"], "refund_method": "CASH",
                              "lines": [{"sale_item_id": sale["items"][0]["sale_item_id"], "qty": 1}]})
    clerk.post("/goods-receipts", {"supplier_id": 1, "lines": [
        {"product_id": product("GRO-002")["product_id"], "qty": 5, "unit_cost": 380}]})
    clerk.post("/stock-adjustments", {"reason": "DAMAGE", "lines": [
        {"product_id": product("SNK-002")["product_id"], "qty_change": -2}]})
    rec = manager.get("/reports/reconciliation").json()
    assert rec["rows"] == []
    top = manager.get("/reports/top-products").json()["rows"]
    assert top and top[0]["sku"] in ("GRO-001", "DAI-002")
    csv_resp = manager.get("/reports/daily-sales", params={"format": "csv"})
    assert csv_resp.headers["content-type"].startswith("text/csv") and "bills" in csv_resp.text


def test_product_csv_import_rejects_duplicate_barcodes(login):
    admin = login("admin")
    bad = "sku,barcode,name,selling_price\nNEW-1,111,Thing,10\nNEW-2,111,Other,12\n"
    r = admin.post("/products/import", {"csv": bad})
    assert r.status_code == 400 and "repeats" in r.json()["detail"]["errors"][0]
    good = "sku,barcode,name,category,selling_price,tax_rate\nNEW-1,111,Thing,Toys,10,12\nGRO-005,,Sugar 1 kg,Groceries,50,5\n"
    r = admin.post("/products/import", {"csv": good})
    assert r.json() == {"created": 1, "updated": 1}


# ---------------------------------------------------------------- dashboard
def test_dashboard_for_managers_and_admins(login, product):
    cashier = login("cashier")
    cashier.open_shift()
    cashier.pay([{"product_id": product("GRO-001")["product_id"], "qty": 2}])
    assert cashier.get("/dashboard").status_code == 403
    d = login("manager").get("/dashboard").json()
    assert d["kpis"]["bills"] == 1 and D(d["kpis"]["sales"]) == D("1152.90")
    assert len(d["trend"]) == 14 and d["top_products"][0]["sku"] == "GRO-001"
    assert d["attention"]["open_shifts"][0]["cashier"] == "Chris Cashier"
    admin = login("admin")
    both = admin.get("/dashboard", params={"scope": "all"}, headers={"X-Outlet-Id": "1"}).json()
    assert both["scope"] == "all" and {o["outlet"] for o in both["by_outlet"]} == {"MAIN", "MALL"}


# ---------------------------------------------------------------- bill history
def test_bill_history_filters_and_summaries(login, product):
    cashier, manager = login("cashier"), login("manager")
    s1 = cashier.open_shift(opening_float=500)
    rice, sugar = product("GRO-001")["product_id"], product("GRO-005")["product_id"]
    b1 = cashier.pay([{"product_id": rice, "qty": 1}]).json()  # 576.45 cash
    b2 = cashier.pay([{"product_id": sugar, "qty": 2}], payments=[{"method": "UPI", "amount": "100.80", "reference": "U1"}]).json()
    cashier.post("/returns", {"sale_id": b2["sale_id"], "refund_method": "CASH",
                              "lines": [{"sale_item_id": b2["items"][0]["sale_item_id"], "qty": 1}]})
    cashier.post(f"/shifts/{s1['shift_id']}/close", {"counted_cash": "1025.85"})
    manager.open_shift()
    b3 = manager.pay([{"product_id": sugar, "qty": 1}]).json()  # 50.40

    everything = manager.get("/bills").json()
    assert [b["bill_no"] for b in everything["bills"]] == [3, 2, 1]
    s = everything["summary"]
    assert s["bills"] == 3 and D(s["total"]) == D("727.65")
    assert D(s["refunds"]["amount"]) == D("50.40") and D(s["net"]) == D("677.25")
    assert {m["method"]: D(m["amount"]) for m in s["by_method"]} == {"CASH": D("626.85"), "UPI": D("100.80")}

    # Filter by shift, by payment method, by bill number; totals follow the filter.
    by_shift = manager.get("/bills", params={"shift_id": s1["shift_id"]}).json()
    assert [b["bill_no"] for b in by_shift["bills"]] == [2, 1] and D(by_shift["summary"]["total"]) == D("677.25")
    assert [b["bill_no"] for b in manager.get("/bills", params={"method": "upi"}).json()["bills"]] == [2]
    assert manager.get("/bills", params={"bill_no": 3}).json()["bills"][0]["sale_id"] == b3["sale_id"]
    assert D(by_shift["bills"][0]["refunded"]) == D("50.40")

    # A cashier only ever sees their own bills.
    mine = cashier.get("/bills").json()
    assert [b["bill_no"] for b in mine["bills"]] == [2, 1]
    assert cashier.get("/bills", params={"cashier_id": manager.user["user_id"]}).json()["summary"]["bills"] == 2

    shifts = {r["shift_id"]: r for r in manager.get("/bills/shifts").json()}
    closed = shifts[s1["shift_id"]]
    assert closed["bills"] == 2 and D(closed["cash"]) == D("576.45") and D(closed["upi"]) == D("100.80")
    assert D(closed["cash_refunds"]) == D("50.40") and D(closed["expected_cash"]) == D("1026.05")
    assert D(closed["variance"]) == D("-0.20")
    assert len(cashier.get("/bills/shifts").json()) == 1

    days = manager.get("/bills/days").json()
    today_row = days[0]
    assert today_row["bills"] == 3 and D(today_row["net"]) == D("677.25") and today_row["shifts"] == 2
    assert today_row["closed_at"] is None

    filters = manager.get("/bills/filters").json()
    assert {c["name"] for c in filters["cashiers"]} == {"Chris Cashier", "Maya Manager"}
    assert len(filters["shifts"]) == 2
    assert manager.get("/bills", params={"frm": "2026-12-09", "to": "2026-12-01"}).status_code == 400
