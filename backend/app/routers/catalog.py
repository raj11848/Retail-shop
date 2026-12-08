"""Products and customers."""
import csv
import io
from decimal import Decimal, InvalidOperation
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException

from ..common import audit, ensure_inventory_rows, get_or_404
from ..db import execute, one, rows, scalar
from ..deps import ADMIN, ALL_ROLES, MANAGER, Ctx, get_ctx, roles
from ..schemas import CustomerIn, CustomerPatch, ProductImportIn, ProductIn, ProductPatch

router = APIRouter()


def _outlet_or_none(ctx: Ctx) -> Optional[int]:
    if ctx.role == ADMIN and ctx.header_outlet_id is None:
        return None
    return ctx.outlet_id


# ---------------------------------------------------------------- products
@router.get("/products", tags=["catalog"])
def search_products(
    q: Optional[str] = None,
    barcode: Optional[str] = None,
    category_id: Optional[int] = None,
    include_inactive: bool = False,
    limit: int = 50,
    ctx: Ctx = Depends(get_ctx),
):
    """Scan (exact barcode or SKU) or type-ahead search (trigram on name)."""
    outlet = _outlet_or_none(ctx)
    return rows(
        ctx.conn,
        "SELECT p.product_id, p.sku, p.barcode, p.name, p.brand, p.unit, p.category_id, c.name AS category, "
        "p.cost_price, p.selling_price, p.tax_rate, p.is_batch_tracked, p.is_active, i.qty_on_hand "
        "FROM product p LEFT JOIN category c USING (category_id) "
        "LEFT JOIN inventory i ON i.product_id = p.product_id AND i.outlet_id = :o "
        "WHERE (:inactive OR p.is_active) "
        "AND (CAST(:bc AS TEXT) IS NULL OR p.barcode = :bc OR p.sku = :bc) "
        "AND (CAST(:cat AS BIGINT) IS NULL OR p.category_id = :cat) "
        "AND (CAST(:q AS TEXT) IS NULL OR p.name ILIKE '%' || :q || '%' OR p.sku ILIKE :q || '%' "
        "     OR p.barcode = :q OR p.name % :q) "
        "ORDER BY (CASE WHEN CAST(:q AS TEXT) IS NULL THEN 0 ELSE -similarity(p.name, :q) END), p.name "
        "LIMIT :l",
        o=outlet, inactive=include_inactive, bc=barcode, cat=category_id, q=q or None, l=min(limit, 500),
    )


@router.get("/products/{product_id}", tags=["catalog"])
def get_product(product_id: int, ctx: Ctx = Depends(get_ctx)):
    return get_or_404(ctx.conn, "SELECT * FROM product WHERE product_id = :id", "Product", id=product_id)


@router.post("/products", tags=["catalog"], status_code=201)
def create_product(body: ProductIn, ctx: Ctx = Depends(roles(ADMIN))):
    pid = _insert_product(ctx, body)
    audit(ctx.conn, ctx.user_id, "CREATE", "product", pid, new=body.model_dump())
    return {"product_id": pid}


def _insert_product(ctx: Ctx, body: ProductIn) -> int:
    pid = scalar(
        ctx.conn,
        "INSERT INTO product (sku, barcode, name, category_id, brand, unit, cost_price, selling_price, tax_rate, "
        "is_batch_tracked) VALUES (:sku, :bc, :n, :cat, :br, :u, :cp, :sp, :tr, :bt) RETURNING product_id",
        sku=body.sku.strip(), bc=(body.barcode or "").strip() or None, n=body.name.strip(), cat=body.category_id,
        br=body.brand, u=body.unit, cp=body.cost_price, sp=body.selling_price, tr=body.tax_rate,
        bt=body.is_batch_tracked,
    )
    ensure_inventory_rows(ctx.conn, product_id=pid)
    return pid


@router.patch("/products/{product_id}", tags=["catalog"])
def update_product(product_id: int, body: ProductPatch, ctx: Ctx = Depends(roles(ADMIN))):
    data = body.model_dump(exclude_unset=True)
    old = get_or_404(ctx.conn, "SELECT * FROM product WHERE product_id = :id", "Product", id=product_id)
    if data:
        sets = ", ".join(f"{c} = :{c}" for c in data)
        execute(ctx.conn, f"UPDATE product SET {sets} WHERE product_id = :id", id=product_id, **data)
    action = "PRICE_CHANGE" if ("selling_price" in data or "cost_price" in data) else "UPDATE"
    audit(ctx.conn, ctx.user_id, action, "product", product_id, old={k: old[k] for k in data}, new=data)
    return one(ctx.conn, "SELECT * FROM product WHERE product_id = :id", id=product_id)


@router.post("/products/import", tags=["catalog"])
def import_products(body: ProductImportIn, ctx: Ctx = Depends(roles(ADMIN))):
    """Bulk CSV import. Columns: sku,barcode,name,category,brand,unit,cost_price,selling_price,tax_rate.
    Existing SKUs are updated; new ones created. Every row is checked before anything is written."""
    reader = csv.DictReader(io.StringIO(body.csv.strip()))
    required = {"sku", "name", "selling_price"}
    if not reader.fieldnames or not required.issubset({f.strip() for f in reader.fieldnames}):
        raise HTTPException(400, "CSV needs at least the columns sku, name, selling_price")
    errors, parsed, seen_bc = [], [], {}
    for n, raw in enumerate(reader, start=2):
        r = {k.strip(): (v or "").strip() for k, v in raw.items() if k}
        try:
            row = {
                "sku": r["sku"], "barcode": r.get("barcode") or None, "name": r["name"],
                "category": r.get("category") or None, "brand": r.get("brand") or None,
                "unit": r.get("unit") or "pcs", "cost_price": Decimal(r.get("cost_price") or "0"),
                "selling_price": Decimal(r["selling_price"]), "tax_rate": Decimal(r.get("tax_rate") or "0"),
            }
        except InvalidOperation:
            errors.append(f"Row {n}: prices and tax rate must be numbers")
            continue
        if not row["sku"] or not row["name"]:
            errors.append(f"Row {n}: sku and name are required")
        if row["barcode"]:
            if row["barcode"] in seen_bc:
                errors.append(f"Row {n}: barcode {row['barcode']} repeats row {seen_bc[row['barcode']]}")
            seen_bc[row["barcode"]] = n
            other = scalar(ctx.conn, "SELECT sku FROM product WHERE barcode = :b AND sku <> :s",
                           b=row["barcode"], s=row["sku"])
            if other:
                errors.append(f"Row {n}: barcode {row['barcode']} already belongs to SKU {other}")
        parsed.append(row)
    if errors:
        raise HTTPException(400, {"message": "Import rejected, nothing was saved", "errors": errors})
    created = updated = 0
    for row in parsed:
        cat_id = None
        if row["category"]:
            cat_id = scalar(ctx.conn, "SELECT category_id FROM category WHERE name = :n AND parent_id IS NULL",
                            n=row["category"])
            if cat_id is None:
                cat_id = scalar(ctx.conn, "INSERT INTO category (name) VALUES (:n) RETURNING category_id",
                                n=row["category"])
        pid = scalar(ctx.conn, "SELECT product_id FROM product WHERE sku = :s", s=row["sku"])
        if pid:
            execute(
                ctx.conn,
                "UPDATE product SET barcode = :bc, name = :n, category_id = :cat, brand = :br, unit = :u, "
                "cost_price = :cp, selling_price = :sp, tax_rate = :tr WHERE product_id = :id",
                bc=row["barcode"], n=row["name"], cat=cat_id, br=row["brand"], u=row["unit"],
                cp=row["cost_price"], sp=row["selling_price"], tr=row["tax_rate"], id=pid,
            )
            updated += 1
        else:
            _insert_product(ctx, ProductIn(
                sku=row["sku"], barcode=row["barcode"], name=row["name"], category_id=cat_id, brand=row["brand"],
                unit=row["unit"], cost_price=row["cost_price"], selling_price=row["selling_price"],
                tax_rate=row["tax_rate"]))
            created += 1
    audit(ctx.conn, ctx.user_id, "IMPORT", "product", None, new={"created": created, "updated": updated})
    return {"created": created, "updated": updated}


# ---------------------------------------------------------------- customers
def _mask(phone: Optional[str]) -> Optional[str]:
    if not phone:
        return phone
    return "•" * max(len(phone) - 4, 0) + phone[-4:]


def _shape_customer(ctx: Ctx, c: dict) -> dict:
    """Cashiers see the last 4 digits of the phone and no email; managers see it all."""
    if ctx.role in (MANAGER, ADMIN):
        return c
    return {**c, "phone": _mask(c.get("phone")), "email": None}


CUSTOMER_COLS = ("c.customer_id, c.phone, c.name, c.email, c.loyalty_points, c.store_credit, c.created_at, "
                 "COALESCE((SELECT SUM(grand_total) FROM sale s WHERE s.customer_id = c.customer_id "
                 "AND s.status = 'COMPLETED'), 0) AS lifetime_spend, "
                 "(SELECT COUNT(*) FROM sale s WHERE s.customer_id = c.customer_id AND s.status = 'COMPLETED') "
                 "AS visits")


@router.get("/customers", tags=["customers"])
def find_customers(phone: Optional[str] = None, q: Optional[str] = None, limit: int = 30,
                   ctx: Ctx = Depends(get_ctx)):
    found = rows(
        ctx.conn,
        f"SELECT {CUSTOMER_COLS} FROM customer c WHERE c.erased_at IS NULL "
        "AND (CAST(:ph AS TEXT) IS NULL OR c.phone = :ph) "
        "AND (CAST(:q AS TEXT) IS NULL OR c.name ILIKE '%' || :q || '%' OR c.phone LIKE '%' || :q || '%') "
        "ORDER BY c.name NULLS LAST LIMIT :l",
        ph=phone or None, q=q or None, l=min(limit, 200),
    )
    return [_shape_customer(ctx, c) for c in found]


@router.get("/customers/{customer_id}", tags=["customers"])
def get_customer(customer_id: int, ctx: Ctx = Depends(get_ctx)):
    c = get_or_404(ctx.conn, f"SELECT {CUSTOMER_COLS} FROM customer c WHERE c.customer_id = :id AND erased_at IS NULL",
                   "Customer", id=customer_id)
    return _shape_customer(ctx, c)


@router.post("/customers", tags=["customers"], status_code=201)
def create_customer(body: CustomerIn, ctx: Ctx = Depends(roles(*ALL_ROLES))):
    if scalar(ctx.conn, "SELECT 1 FROM customer WHERE phone = :p", p=body.phone.strip()):
        raise HTTPException(409, "A customer with this phone number already exists")
    cid = scalar(ctx.conn, "INSERT INTO customer (phone, name, email) VALUES (:p, :n, :e) RETURNING customer_id",
                 p=body.phone.strip(), n=body.name, e=body.email)
    return get_customer(cid, ctx)


@router.patch("/customers/{customer_id}", tags=["customers"])
def update_customer(customer_id: int, body: CustomerPatch, ctx: Ctx = Depends(roles(MANAGER, ADMIN))):
    data = body.model_dump(exclude_unset=True)
    get_or_404(ctx.conn, "SELECT 1 AS x FROM customer WHERE customer_id = :id AND erased_at IS NULL", "Customer",
               id=customer_id)
    if data:
        sets = ", ".join(f"{c} = :{c}" for c in data)
        execute(ctx.conn, f"UPDATE customer SET {sets} WHERE customer_id = :id", id=customer_id, **data)
    return get_customer(customer_id, ctx)


@router.get("/customers/{customer_id}/sales", tags=["customers"])
def customer_sales(customer_id: int, ctx: Ctx = Depends(get_ctx)):
    return rows(
        ctx.conn,
        "SELECT s.sale_id, s.business_date, s.bill_no, o.code AS outlet, s.grand_total, s.created_at "
        "FROM sale s JOIN outlet o USING (outlet_id) "
        "WHERE s.customer_id = :c AND s.status = 'COMPLETED' ORDER BY s.created_at DESC LIMIT 200",
        c=customer_id,
    )


@router.get("/customers/{customer_id}/export", tags=["customers"])
def export_customer(customer_id: int, ctx: Ctx = Depends(roles(MANAGER, ADMIN))):
    """Everything held about a customer, for a data-access request."""
    c = get_or_404(ctx.conn, "SELECT * FROM customer WHERE customer_id = :id", "Customer", id=customer_id)
    audit(ctx.conn, ctx.user_id, "EXPORT", "customer", customer_id)
    return {"customer": c, "sales": customer_sales(customer_id, ctx),
            "loyalty": rows(ctx.conn, "SELECT * FROM loyalty_ledger WHERE customer_id = :c ORDER BY entry_id",
                            c=customer_id)}


@router.post("/customers/{customer_id}/erase", tags=["customers"])
def erase_customer(customer_id: int, ctx: Ctx = Depends(roles(MANAGER, ADMIN))):
    """Blank personal fields, keep sales rows (design doc: no hard deletes of business data)."""
    get_or_404(ctx.conn, "SELECT 1 AS x FROM customer WHERE customer_id = :id AND erased_at IS NULL", "Customer",
               id=customer_id)
    execute(ctx.conn, "UPDATE customer SET phone = NULL, name = NULL, email = NULL, erased_at = now() "
                      "WHERE customer_id = :id", id=customer_id)
    audit(ctx.conn, ctx.user_id, "ERASE", "customer", customer_id)
    return {"customer_id": customer_id, "erased": True}
