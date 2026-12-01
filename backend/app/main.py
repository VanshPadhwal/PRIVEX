"""FastAPI application factory."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.router import api_router
from app.core.config import get_settings
from app.core.errors import install_error_handlers
from app.core.logging import configure_logging
from app.core.middleware import BodySizeLimitMiddleware, RequestContextMiddleware

log = logging.getLogger("privex")


@asynccontextmanager
async def lifespan(app: FastAPI):  # type: ignore[no-untyped-def]
    settings = get_settings()
    scheduler = None
    if settings.jobs_enabled and settings.env != "test":
        from app.jobs.scheduler import Scheduler

        scheduler = Scheduler(interval_seconds=settings.job_interval_seconds)
        scheduler.start()
    log.info("privex api started", extra={"env": settings.env, "demo_mode": settings.demo_mode, "jobs": bool(scheduler)})
    if settings.env != "test":
        _warn_if_privileged_db_role()
    try:
        yield
    finally:
        if scheduler:
            await scheduler.stop()


def _warn_if_privileged_db_role() -> None:
    """Log (never fail start-up) when the runtime database role could tamper with the audit trail."""
    from app.db.roles import runtime_role_problems
    from app.db.session import get_sessionmaker

    try:
        with get_sessionmaker()() as db:
            problems = runtime_role_problems(db)
    except Exception:  # the readiness probe reports database problems
        return
    if problems:
        log.warning(
            "runtime database role is over-privileged: " + "; ".join(problems) + ". Run with a separate role (privex grant-app-role).",
            extra={"db_role_hardened": False},
        )
    else:
        log.info("runtime database role is least-privileged", extra={"db_role_hardened": True})


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level, settings.log_json)
    prod = settings.env == "production"
    app = FastAPI(
        title="PRIVEX API",
        version="0.1.0",
        description="Intelligent Database Access Governance — secure access, smarter permissions, complete visibility.",
        lifespan=lifespan,
        # Interactive docs are disabled in production.
        docs_url=None if prod else "/api/docs",
        redoc_url=None,
        openapi_url=None if prod else "/api/openapi.json",
    )
    app.add_middleware(BodySizeLimitMiddleware)
    app.add_middleware(RequestContextMiddleware, hsts=prod)  # outermost: adds headers to every response
    if settings.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origins,
            allow_credentials=True,
            allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
            allow_headers=["Content-Type", "X-CSRF-Token", "X-Request-ID"],
        )
    install_error_handlers(app)
    app.include_router(api_router, prefix="/api")
    return app


app = create_app()
