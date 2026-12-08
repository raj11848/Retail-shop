-- Retail Shop Management System: PostgreSQL schema
-- Mirrors the "Data model" and "Data integrity and concurrency" sections of the design doc.
-- Money NUMERIC(12,2), quantities NUMERIC(12,3).

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------- reference
CREATE TABLE outlet (
  outlet_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code           TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  address        TEXT,
  phone          TEXT,
  timezone       TEXT NOT NULL DEFAULT 'UTC',
  tax_reg_no     TEXT,
  last_bill_no   BIGINT NOT NULL DEFAULT 0,
  last_return_no BIGINT NOT NULL DEFAULT 0,
  is_active      BOOLEAN NOT NULL DEFAULT true,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE app_user (
  user_id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  outlet_id          BIGINT REFERENCES outlet,
  name               TEXT NOT NULL,
  username           TEXT NOT NULL UNIQUE,
  password_hash      TEXT NOT NULL,
  pin_hash           TEXT,
  role               TEXT NOT NULL CHECK (role IN ('CASHIER','MANAGER','CLERK','ADMIN')),
  discount_limit_pct NUMERIC(5,2) NOT NULL DEFAULT 5 CHECK (discount_limit_pct BETWEEN 0 AND 100),
  is_active          BOOLEAN NOT NULL DEFAULT true,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (role = 'ADMIN' OR outlet_id IS NOT NULL)
);

CREATE TABLE category (
  category_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parent_id   BIGINT REFERENCES category ON DELETE RESTRICT,
  name        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (parent_id, name)
);

CREATE TABLE supplier (
  supplier_id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name               TEXT NOT NULL,
  phone              TEXT,
  email              TEXT,
  tax_reg_no         TEXT,
  payment_terms_days INT NOT NULL DEFAULT 30 CHECK (payment_terms_days >= 0),
  is_active          BOOLEAN NOT NULL DEFAULT true,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- inventory
CREATE TABLE product (
  product_id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sku              TEXT NOT NULL UNIQUE,
  barcode          TEXT UNIQUE,
  name             TEXT NOT NULL,
  category_id      BIGINT REFERENCES category ON DELETE RESTRICT,
  brand            TEXT,
  unit             TEXT NOT NULL DEFAULT 'pcs',
  cost_price       NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
  selling_price    NUMERIC(12,2) NOT NULL CHECK (selling_price >= 0),
  tax_rate         NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (tax_rate BETWEEN 0 AND 100),
  is_batch_tracked BOOLEAN NOT NULL DEFAULT false,
  is_active        BOOLEAN NOT NULL DEFAULT true,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX product_name_trgm ON product USING gin (name gin_trgm_ops);
CREATE INDEX product_category_idx ON product (category_id);

CREATE TABLE inventory (
  outlet_id     BIGINT NOT NULL REFERENCES outlet,
  product_id    BIGINT NOT NULL REFERENCES product,
  qty_on_hand   NUMERIC(12,3) NOT NULL DEFAULT 0,
  reorder_level NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  reorder_qty   NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (reorder_qty >= 0),
  row_version   INT NOT NULL DEFAULT 0,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (outlet_id, product_id),
  CHECK (qty_on_hand >= 0)
);
CREATE INDEX inventory_low_stock_idx ON inventory (outlet_id) WHERE qty_on_hand <= reorder_level;

CREATE TABLE product_batch (
  batch_id    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id  BIGINT NOT NULL REFERENCES product,
  outlet_id   BIGINT NOT NULL REFERENCES outlet,
  batch_no    TEXT NOT NULL,
  expiry_date DATE,
  qty         NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (qty >= 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (outlet_id, product_id, batch_no)
);

CREATE TABLE stock_adjustment (
  adjustment_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  outlet_id     BIGINT NOT NULL REFERENCES outlet,
  reason        TEXT NOT NULL CHECK (reason IN ('DAMAGE','THEFT','EXPIRY','COUNT','OTHER')),
  note          TEXT,
  created_by    BIGINT NOT NULL REFERENCES app_user,
  approved_by   BIGINT REFERENCES app_user,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE stock_transfer (
  transfer_id    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_outlet_id BIGINT NOT NULL REFERENCES outlet,
  to_outlet_id   BIGINT NOT NULL REFERENCES outlet,
  status         TEXT NOT NULL CHECK (status IN ('SENT','RECEIVED')),
  sent_by        BIGINT NOT NULL REFERENCES app_user,
  received_by    BIGINT REFERENCES app_user,
  sent_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  received_at    TIMESTAMPTZ,
  CHECK (from_outlet_id <> to_outlet_id)
);

CREATE TABLE stock_transfer_item (
  transfer_id BIGINT NOT NULL REFERENCES stock_transfer,
  product_id  BIGINT NOT NULL REFERENCES product,
  qty         NUMERIC(12,3) NOT NULL CHECK (qty > 0),
  PRIMARY KEY (transfer_id, product_id)
);

-- ---------------------------------------------------------------- purchasing
CREATE TABLE purchase_order (
  po_id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  outlet_id   BIGINT NOT NULL REFERENCES outlet,
  supplier_id BIGINT NOT NULL REFERENCES supplier,
  status      TEXT NOT NULL CHECK (status IN ('DRAFT','SENT','PARTIAL','CLOSED')),
  ordered_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expected_at DATE,
  total       NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_by  BIGINT NOT NULL REFERENCES app_user,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE purchase_order_item (
  po_id        BIGINT NOT NULL REFERENCES purchase_order,
  product_id   BIGINT NOT NULL REFERENCES product,
  qty_ordered  NUMERIC(12,3) NOT NULL CHECK (qty_ordered > 0),
  qty_received NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (qty_received >= 0),
  unit_cost    NUMERIC(12,2) NOT NULL CHECK (unit_cost >= 0),
  PRIMARY KEY (po_id, product_id)
);

CREATE TABLE goods_receipt (
  grn_id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  po_id               BIGINT REFERENCES purchase_order,
  outlet_id           BIGINT NOT NULL REFERENCES outlet,
  supplier_id         BIGINT NOT NULL REFERENCES supplier,
  supplier_invoice_no TEXT,
  received_by         BIGINT NOT NULL REFERENCES app_user,
  received_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE goods_receipt_item (
  grn_item_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  grn_id      BIGINT NOT NULL REFERENCES goods_receipt,
  product_id  BIGINT NOT NULL REFERENCES product,
  batch_id    BIGINT REFERENCES product_batch,
  qty         NUMERIC(12,3) NOT NULL CHECK (qty > 0),
  unit_cost   NUMERIC(12,2) NOT NULL CHECK (unit_cost >= 0),
  batch_no    TEXT,
  expiry_date DATE
);

-- ---------------------------------------------------------------- customers
CREATE TABLE customer (
  customer_id    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  phone          TEXT UNIQUE,
  name           TEXT,
  email          TEXT,
  loyalty_points INT NOT NULL DEFAULT 0 CHECK (loyalty_points >= 0),
  store_credit   NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (store_credit >= 0),
  erased_at      TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (erased_at IS NOT NULL OR phone IS NOT NULL)
);

-- ---------------------------------------------------------------- sales
CREATE TABLE shift (
  shift_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  outlet_id     BIGINT NOT NULL REFERENCES outlet,
  user_id       BIGINT NOT NULL REFERENCES app_user,
  opening_float NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (opening_float >= 0),
  expected_cash NUMERIC(12,2),
  counted_cash  NUMERIC(12,2),
  opened_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at     TIMESTAMPTZ
);
CREATE UNIQUE INDEX shift_one_open_per_user ON shift (user_id) WHERE closed_at IS NULL;

CREATE TABLE sale (
  sale_id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  outlet_id       BIGINT NOT NULL REFERENCES outlet,
  bill_no         BIGINT,
  shift_id        BIGINT NOT NULL REFERENCES shift,
  customer_id     BIGINT REFERENCES customer,
  status          TEXT NOT NULL CHECK (status IN ('HELD','COMPLETED','VOIDED')),
  business_date   DATE NOT NULL,
  idempotency_key UUID UNIQUE,
  subtotal        NUMERIC(12,2) NOT NULL,
  discount_total  NUMERIC(12,2) NOT NULL DEFAULT 0,
  tax_total       NUMERIC(12,2) NOT NULL,
  grand_total     NUMERIC(12,2) NOT NULL CHECK (grand_total >= 0),
  points_earned   INT NOT NULL DEFAULT 0,
  approved_by     BIGINT REFERENCES app_user,
  note            TEXT,
  created_by      BIGINT NOT NULL REFERENCES app_user,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (outlet_id, bill_no),
  CHECK (status = 'HELD' OR status = 'VOIDED' OR bill_no IS NOT NULL)
);
CREATE INDEX sale_outlet_date_idx ON sale (outlet_id, business_date);
CREATE INDEX sale_customer_idx ON sale (customer_id, created_at);
CREATE INDEX sale_shift_idx ON sale (shift_id);

CREATE TABLE sale_item (
  sale_item_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sale_id      BIGINT NOT NULL REFERENCES sale ON DELETE RESTRICT,
  line_no      INT NOT NULL,
  product_id   BIGINT NOT NULL REFERENCES product,
  qty          NUMERIC(12,3) NOT NULL CHECK (qty > 0),
  unit_price   NUMERIC(12,2) NOT NULL,
  unit_cost    NUMERIC(12,2) NOT NULL DEFAULT 0,
  discount     NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  tax_rate     NUMERIC(5,2)  NOT NULL,
  tax_amount   NUMERIC(12,2) NOT NULL,
  line_total   NUMERIC(12,2) NOT NULL,
  UNIQUE (sale_id, line_no)
);
CREATE INDEX sale_item_product_idx ON sale_item (product_id);

CREATE TABLE payment (
  payment_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sale_id    BIGINT NOT NULL REFERENCES sale,
  method     TEXT NOT NULL CHECK (method IN ('CASH','CARD','UPI','POINTS','CREDIT')),
  amount     NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  reference  TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX payment_sale_idx ON payment (sale_id);

CREATE TABLE sale_return (
  return_id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  outlet_id        BIGINT NOT NULL REFERENCES outlet,
  return_no        BIGINT NOT NULL,
  original_sale_id BIGINT NOT NULL REFERENCES sale,
  shift_id         BIGINT NOT NULL REFERENCES shift,
  reason           TEXT,
  refund_method    TEXT NOT NULL CHECK (refund_method IN ('CASH','CARD','UPI','CREDIT')),
  total            NUMERIC(12,2) NOT NULL CHECK (total >= 0),
  points_reversed  INT NOT NULL DEFAULT 0,
  business_date    DATE NOT NULL,
  created_by       BIGINT NOT NULL REFERENCES app_user,
  approved_by      BIGINT REFERENCES app_user,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (outlet_id, return_no)
);
CREATE INDEX sale_return_sale_idx ON sale_return (original_sale_id);

CREATE TABLE return_item (
  return_item_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  return_id      BIGINT NOT NULL REFERENCES sale_return,
  sale_item_id   BIGINT NOT NULL REFERENCES sale_item,
  qty            NUMERIC(12,3) NOT NULL CHECK (qty > 0),
  refund_amount  NUMERIC(12,2) NOT NULL CHECK (refund_amount >= 0),
  restock        BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE loyalty_ledger (
  entry_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id   BIGINT NOT NULL REFERENCES customer,
  sale_id       BIGINT REFERENCES sale,
  return_id     BIGINT REFERENCES sale_return,
  points_change INT NOT NULL CHECK (points_change <> 0),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE day_close (
  outlet_id     BIGINT NOT NULL REFERENCES outlet,
  business_date DATE NOT NULL,
  closed_by     BIGINT NOT NULL REFERENCES app_user,
  closed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  totals        JSONB NOT NULL,
  PRIMARY KEY (outlet_id, business_date)
);

-- The stock ledger. Declared after the documents it references.
CREATE TABLE stock_movement (
  movement_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  outlet_id     BIGINT NOT NULL,
  product_id    BIGINT NOT NULL,
  batch_id      BIGINT REFERENCES product_batch,
  qty_change    NUMERIC(12,3) NOT NULL CHECK (qty_change <> 0),
  movement_type TEXT NOT NULL CHECK (movement_type IN
                ('SALE','RETURN','RECEIPT','ADJUSTMENT','TRANSFER_OUT','TRANSFER_IN','COUNT','OPENING')),
  ref_type      TEXT NOT NULL,
  ref_id        BIGINT NOT NULL,
  unit_cost     NUMERIC(12,2),
  business_date DATE NOT NULL,
  created_by    BIGINT NOT NULL REFERENCES app_user,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (outlet_id, product_id) REFERENCES inventory
);
CREATE INDEX stock_movement_lookup_idx ON stock_movement (outlet_id, product_id, created_at);

CREATE TABLE audit_log (
  audit_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    BIGINT REFERENCES app_user,
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  BIGINT,
  old_value  JSONB,
  new_value  JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_entity_idx ON audit_log (entity, entity_id);

-- ---------------------------------------------------------------- updated_at triggers
CREATE TRIGGER outlet_updated   BEFORE UPDATE ON outlet         FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER user_updated     BEFORE UPDATE ON app_user       FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER supplier_updated BEFORE UPDATE ON supplier       FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER product_updated  BEFORE UPDATE ON product        FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER inventory_updated BEFORE UPDATE ON inventory     FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER customer_updated BEFORE UPDATE ON customer       FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER po_updated       BEFORE UPDATE ON purchase_order FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- integrity rules
-- Append-only ledgers: no UPDATE or DELETE, whatever role connects.
CREATE OR REPLACE FUNCTION forbid_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$ LANGUAGE plpgsql;

CREATE TRIGGER stock_movement_append_only BEFORE UPDATE OR DELETE ON stock_movement
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER loyalty_ledger_append_only BEFORE UPDATE OR DELETE ON loyalty_ledger
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Locked days: nothing new lands on a business date that has been closed.
CREATE OR REPLACE FUNCTION forbid_closed_day() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM day_close d
              WHERE d.outlet_id = NEW.outlet_id AND d.business_date = NEW.business_date) THEN
    RAISE EXCEPTION 'business date % is closed for outlet %', NEW.business_date, NEW.outlet_id
      USING ERRCODE = 'P0002';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER sale_day_lock BEFORE INSERT OR UPDATE ON sale
  FOR EACH ROW EXECUTE FUNCTION forbid_closed_day();
CREATE TRIGGER sale_return_day_lock BEFORE INSERT OR UPDATE ON sale_return
  FOR EACH ROW EXECUTE FUNCTION forbid_closed_day();
CREATE TRIGGER stock_movement_day_lock BEFORE INSERT ON stock_movement
  FOR EACH ROW EXECUTE FUNCTION forbid_closed_day();

-- Sales are never edited once completed: only a HELD bill may change (to COMPLETED never; to VOIDED yes).
CREATE OR REPLACE FUNCTION guard_sale() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'sales are never deleted' USING ERRCODE = 'P0003';
  END IF;
  IF OLD.status <> 'HELD' THEN
    RAISE EXCEPTION 'sale % is % and cannot change', OLD.sale_id, OLD.status USING ERRCODE = 'P0003';
  END IF;
  IF NEW.status <> 'VOIDED' THEN
    RAISE EXCEPTION 'a held sale can only be voided; completing it creates a new sale' USING ERRCODE = 'P0003';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER sale_guard BEFORE UPDATE OR DELETE ON sale FOR EACH ROW EXECUTE FUNCTION guard_sale();

CREATE OR REPLACE FUNCTION guard_sale_child() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% rows are never edited or deleted', TG_TABLE_NAME USING ERRCODE = 'P0003';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER sale_item_guard BEFORE UPDATE OR DELETE ON sale_item FOR EACH ROW EXECUTE FUNCTION guard_sale_child();
CREATE TRIGGER payment_guard   BEFORE UPDATE OR DELETE ON payment   FOR EACH ROW EXECUTE FUNCTION guard_sale_child();
CREATE TRIGGER return_guard    BEFORE UPDATE OR DELETE ON sale_return FOR EACH ROW EXECUTE FUNCTION guard_sale_child();
CREATE TRIGGER return_item_guard BEFORE UPDATE OR DELETE ON return_item FOR EACH ROW EXECUTE FUNCTION guard_sale_child();

-- SUM(payment.amount) = sale.grand_total for every completed sale, checked at commit.
CREATE OR REPLACE FUNCTION check_sale_paid() RETURNS trigger AS $$
DECLARE
  sid BIGINT := NEW.sale_id;  -- both sale and payment rows carry sale_id
  st TEXT; total NUMERIC; paid NUMERIC;
BEGIN
  SELECT status, grand_total INTO st, total FROM sale WHERE sale_id = sid;
  IF st = 'COMPLETED' THEN
    SELECT COALESCE(SUM(amount), 0) INTO paid FROM payment WHERE sale_id = sid;
    IF paid <> total THEN
      RAISE EXCEPTION 'sale % is paid % but totals %', sid, paid, total USING ERRCODE = 'P0004';
    END IF;
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER sale_paid_check AFTER INSERT ON sale
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_sale_paid();
CREATE CONSTRAINT TRIGGER payment_paid_check AFTER INSERT ON payment
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_sale_paid();
