"""FastAPI application: REST API under /api/v1, and the built front end when it is present."""
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException
from sqlalchemy.exc import DBAPIError

from . import config
from .routers import admin, bills, catalog, dashboard, reports, sales, stock

app = FastAPI(
    title="Retail Shop Management System",
    version="1.0.0",
    # The interactive API docs are for development; production does not publish them.
    docs_url=None if config.PRODUCTION else "/docs",
    redoc_url=None,
    openapi_url=None if config.PRODUCTION else "/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)

for r in (admin.router, catalog.router, stock.router, sales.router, reports.router, dashboard.router, bills.router):
    app.include_router(r, prefix="/api/v1")

# Database rules surface as clear 4xx errors instead of 500s.
_SQLSTATE = {
    "P0001": (409, "This record is append-only"),
    "P0002": (409, "That business day is closed"),
    "P0003": (409, "Completed sales cannot be changed"),
    "P0004": (409, "Payments do not match the bill total"),
    "23505": (409, "That value is already in use"),
    "23503": (409, "A linked record is missing or still in use"),
    "23514": (409, "That change breaks a data rule"),
    "40P01": (409, "The system was busy, please retry"),
}


@app.exception_handler(StarletteHTTPException)
async def http_error(_: Request, exc: StarletteHTTPException):
    # Details may carry Decimals (e.g. short-stock quantities); encode them safely.
    return JSONResponse(status_code=exc.status_code, content={"detail": jsonable_encoder(exc.detail)},
                        headers=getattr(exc, "headers", None))


@app.exception_handler(DBAPIError)
async def db_error(_: Request, exc: DBAPIError):
    state = getattr(exc.orig, "sqlstate", None)
    status, message = _SQLSTATE.get(state, (500, "Database error"))
    diag = getattr(exc.orig, "diag", None)
    detail = getattr(diag, "message_primary", None) or str(exc.orig).split("\n")[0]
    body = {"message": message}
    if not (config.PRODUCTION and status == 500):  # unexpected database errors stay out of public responses
        body["db"] = detail
    return JSONResponse(status_code=status, content={"detail": body})


@app.get("/api/v1/health")
def health():
    return {"ok": True}


# ---------------------------------------------------------------- the built front end
# One service serves both the API and the React app, so the whole system lives at one URL.
_static = Path(config.STATIC_DIR).resolve()
if (_static / "index.html").is_file():
    if (_static / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=_static / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith("api/"):
            raise HTTPException(404, "Not found")
        target = (_static / path).resolve()
        if path and target.is_file() and _static in target.parents:
            return FileResponse(target)
        # Any other path is a client-side route (/till, /bills, ...): hand back the app shell.
        return FileResponse(_static / "index.html", headers={"Cache-Control": "no-cache"})
