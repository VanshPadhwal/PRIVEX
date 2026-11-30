"""Liveness and readiness probes (no authentication, no sensitive data)."""

from __future__ import annotations

from alembic.config import Config
from alembic.script import ScriptDirectory
from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.db.session import get_db

router = APIRouter(prefix="/health", tags=["health"])


def _expected_head() -> str | None:
    from pathlib import Path

    ini = Path(__file__).resolve().parents[3] / "alembic.ini"
    if not ini.exists():
        return None
    return ScriptDirectory.from_config(Config(str(ini))).get_current_head()


@router.get("/live")
def live() -> dict[str, str]:
    """The process is up."""
    return {"status": "ok"}


@router.get("/ready")
def ready(db: Session = Depends(get_db)) -> JSONResponse:
    """Database reachable and schema at the expected migration."""
    try:
        db.execute(text("SELECT 1"))
        current = db.execute(text("SELECT version_num FROM alembic_version")).scalar()
    except Exception:  # noqa: BLE001 — report not-ready without leaking details
        return JSONResponse(status_code=503, content={"status": "unavailable", "database": "unreachable"})
    expected = _expected_head()
    if expected and current != expected:
        return JSONResponse(status_code=503, content={"status": "migrations_pending", "database": "ok"})
    return JSONResponse(content={"status": "ok", "database": "ok", "schema": current})
