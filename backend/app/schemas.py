"""Request bodies. Responses are plain dicts built from SQL rows."""
from datetime import date
from decimal import Decimal
from typing import List, Optional

from pydantic import BaseModel, Field, field_validator

Qty = Decimal
Money = Decimal


class LoginIn(BaseModel):
    username: str
    password: str


# ---------------------------------------------------------------- admin / catalog
class OutletIn(BaseModel):
    code: str = Field(min_length=1, max_length=20)
    name: str = Field(min_length=1)
    address: Optional[str] = None
    phone: Optional[str] = None
    timezone: str = "UTC"
    tax_reg_no: Optional[str] = None


class OutletPatch(BaseModel):
    name: Optional[str] = None
    address: Optional[str] = None
    phone: Optional[str] = None
    timezone: Optional[str] = None
    tax_reg_no: Optional[str] = None
    is_active: Optional[bool] = None


class UserIn(BaseModel):
    name: str = Field(min_length=1)
    username: str = Field(min_length=3)
    password: str = Field(min_length=8)
    role: str
    outlet_id: Optional[int] = None
    discount_limit_pct: Decimal = Decimal("5")
    pin: Optional[str] = Field(None, pattern=r"^\d{6}$")


class UserPatch(BaseModel):
    name: Optional[str] = None
    password: Optional[str] = Field(None, min_length=8)
    role: Optional[str] = None
    outlet_id: Optional[int] = None
    discount_limit_pct: Optional[Decimal] = None
    pin: Optional[str] = Field(None, pattern=r"^\d{6}$")
    is_active: Optional[bool] = None


class CategoryIn(BaseModel):
    name: str = Field(min_length=1)
    parent_id: Optional[int] = None


class SupplierIn(BaseModel):
    name: str = Field(min_length=1)
    phone: Optional[str] = None
    email: Optional[str] = None
    tax_reg_no: Optional[str] = None
    payment_terms_days: int = 30


class SupplierPatch(BaseModel):
    name: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    tax_reg_no: Optional[str] = None
    payment_terms_days: Optional[int] = None
    is_active: Optional[bool] = None


class ProductIn(BaseModel):
    sku: str = Field(min_length=1)
    barcode: Optional[str] = None
    name: str = Field(min_length=1)
    category_id: Optional[int] = None
    brand: Optional[str] = None
    unit: str = "pcs"
    cost_price: Money = Decimal("0")
    selling_price: Money
    tax_rate: Decimal = Decimal("0")
    is_batch_tracked: bool = False


class ProductPatch(BaseModel):
    barcode: Optional[str] = None
    name: Optional[str] = None
    category_id: Optional[int] = None
    brand: Optional[str] = None
    unit: Optional[str] = None
    cost_price: Optional[Money] = None
    selling_price: Optional[Money] = None
    tax_rate: Optional[Decimal] = None
    is_batch_tracked: Optional[bool] = None
    is_active: Optional[bool] = None


class ProductImportIn(BaseModel):
    csv: str


class InventoryPatch(BaseModel):
    reorder_level: Optional[Qty] = Field(None, ge=0)
    reorder_qty: Optional[Qty] = Field(None, ge=0)


# ---------------------------------------------------------------- customers
class CustomerIn(BaseModel):
    phone: str = Field(min_length=5, max_length=20)
    name: Optional[str] = None
    email: Optional[str] = None


class CustomerPatch(BaseModel):
    phone: Optional[str] = Field(None, min_length=5, max_length=20)
    name: Optional[str] = None
    email: Optional[str] = None


# ---------------------------------------------------------------- sales
class ShiftOpenIn(BaseModel):
    opening_float: Money = Field(Decimal("0"), ge=0)


class ShiftCloseIn(BaseModel):
    counted_cash: Money = Field(ge=0)


class CartLine(BaseModel):
    product_id: int
    qty: Qty = Field(gt=0)
    discount_pct: Decimal = Field(Decimal("0"), ge=0, le=100)


class PaymentIn(BaseModel):
    method: str
    amount: Money = Field(gt=0)
    reference: Optional[str] = None

    @field_validator("method")
    @classmethod
    def known_method(cls, v: str) -> str:
        v = v.upper()
        if v not in ("CASH", "CARD", "UPI", "POINTS", "CREDIT"):
            raise ValueError("unknown payment method")
        return v


class CheckoutIn(BaseModel):
    lines: List[CartLine] = Field(min_length=1)
    customer_id: Optional[int] = None
    bill_discount_pct: Decimal = Field(Decimal("0"), ge=0, le=100)
    payments: List[PaymentIn] = Field(min_length=1)
    override_pin: Optional[str] = None
    note: Optional[str] = None


class HoldIn(BaseModel):
    lines: List[CartLine] = Field(min_length=1)
    customer_id: Optional[int] = None
    bill_discount_pct: Decimal = Field(Decimal("0"), ge=0, le=100)
    note: Optional[str] = None


class ReturnLineIn(BaseModel):
    sale_item_id: int
    qty: Qty = Field(gt=0)
    restock: bool = True


class ReturnIn(BaseModel):
    sale_id: int
    lines: List[ReturnLineIn] = Field(min_length=1)
    refund_method: str
    reason: Optional[str] = None
    override_pin: Optional[str] = None

    @field_validator("refund_method")
    @classmethod
    def known_method(cls, v: str) -> str:
        v = v.upper()
        if v not in ("CASH", "CARD", "UPI", "CREDIT"):
            raise ValueError("refund to CASH, CARD, UPI or CREDIT (store credit)")
        return v


class DayCloseIn(BaseModel):
    business_date: Optional[date] = None


# ---------------------------------------------------------------- stock
class AdjustLine(BaseModel):
    product_id: int
    counted_qty: Optional[Qty] = Field(None, ge=0)  # a stock count
    qty_change: Optional[Qty] = None  # a direct adjustment (+/-)


class AdjustmentIn(BaseModel):
    reason: str
    note: Optional[str] = None
    lines: List[AdjustLine] = Field(min_length=1)
    override_pin: Optional[str] = None

    @field_validator("reason")
    @classmethod
    def known_reason(cls, v: str) -> str:
        v = v.upper()
        if v not in ("DAMAGE", "THEFT", "EXPIRY", "COUNT", "OTHER"):
            raise ValueError("reason must be DAMAGE, THEFT, EXPIRY, COUNT or OTHER")
        return v


class TransferLine(BaseModel):
    product_id: int
    qty: Qty = Field(gt=0)


class TransferIn(BaseModel):
    to_outlet_id: int
    lines: List[TransferLine] = Field(min_length=1)


class POLine(BaseModel):
    product_id: int
    qty_ordered: Qty = Field(gt=0)
    unit_cost: Money = Field(ge=0)


class POIn(BaseModel):
    supplier_id: int
    expected_at: Optional[date] = None
    lines: List[POLine] = Field(min_length=1)
    send: bool = False


class GRLine(BaseModel):
    product_id: int
    qty: Qty = Field(gt=0)
    unit_cost: Money = Field(ge=0)
    batch_no: Optional[str] = None
    expiry_date: Optional[date] = None


class GoodsReceiptIn(BaseModel):
    po_id: Optional[int] = None
    supplier_id: Optional[int] = None
    supplier_invoice_no: Optional[str] = None
    lines: List[GRLine] = Field(min_length=1)
