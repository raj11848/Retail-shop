"""Runtime settings, read from environment variables with development defaults."""
import os
from decimal import Decimal


def _env(name: str, default: str) -> str:
    return os.environ.get(name, default)


APP_ENV = _env("APP_ENV", "development")  # "production" on Render
PRODUCTION = APP_ENV == "production"


def _db_url(url: str) -> str:
    """Hosts such as Render hand out postgres:// or postgresql:// URLs; SQLAlchemy needs the psycopg driver named."""
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    if url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    return url


DATABASE_URL = _db_url(_env("DATABASE_URL", "postgresql+psycopg://retail:retail_dev@localhost:5432/retail"))

_DEV_SECRET = "dev-only-change-me"
JWT_SECRET = _env("JWT_SECRET", _DEV_SECRET)
JWT_HOURS = int(_env("JWT_HOURS", "8"))  # one shift
if PRODUCTION and (JWT_SECRET == _DEV_SECRET or len(JWT_SECRET) < 32):
    # Anyone who knows the signing secret can forge a login, so production refuses the default.
    raise RuntimeError("Set JWT_SECRET to a random value of at least 32 characters in production")

# Browser origins allowed to call the API from another site. Not needed when the API serves the app itself.
CORS_ORIGINS = [o.strip() for o in _env("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",") if o.strip()]

# Where the built front end lives (frontend/dist). When present, the API serves it, so one URL runs everything.
STATIC_DIR = _env("STATIC_DIR", os.path.join(os.path.dirname(__file__), "..", "..", "frontend", "dist"))

# Business rules (design doc defaults; see "Open questions" for loyalty rules)
LOYALTY_EARN_PER = Decimal(_env("LOYALTY_EARN_PER", "100"))  # 1 point per 100 currency units spent
POINT_VALUE = Decimal(_env("POINT_VALUE", "1"))  # 1 point redeems for 1 currency unit
RETURN_WINDOW_DAYS = int(_env("RETURN_WINDOW_DAYS", "14"))
RETURN_APPROVAL_LIMIT = Decimal(_env("RETURN_APPROVAL_LIMIT", "5000"))
COUNT_VARIANCE_PCT = Decimal(_env("COUNT_VARIANCE_PCT", "2"))
COUNT_VARIANCE_UNITS = Decimal(_env("COUNT_VARIANCE_UNITS", "5"))
DEAD_STOCK_DAYS = int(_env("DEAD_STOCK_DAYS", "90"))
