"""Connector endpoints. Secrets are write-only: they are accepted, encrypted and never returned."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field, SecretStr
from sqlalchemy import select

from app.adapters.base import CAPABILITIES
from app.api.deps import Ctx, current_ctx
from app.core.ratelimit import connector_probe_limiter
from app.models import ConnectorOperation, DbConnection
from app.services import connectors as svc

router = APIRouter(tags=["connectors"])


class _B(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ConnectionIn(_B):
    database_id: str = Field(min_length=1, max_length=32)
    host: str = Field(min_length=1, max_length=255, pattern=r"^[A-Za-z0-9.\-]+$")
    port: int = Field(ge=1, le=65535)
    dbname: str = Field(min_length=1, max_length=63, pattern=r"^[A-Za-z_][A-Za-z0-9_$]*$")
    username: str = Field(min_length=1, max_length=63, pattern=r"^[A-Za-z_][A-Za-z0-9_$]*$")
    password: SecretStr = Field(min_length=1, max_length=512)
    ssl_mode: Literal["disable", "prefer", "require", "verify-ca", "verify-full"] = "prefer"
    mode: Literal["read_only", "managed"] = "read_only"


class ConnectionUpdate(_B):
    # Re-point the connection (e.g. the database moved). Resets it to untested and read-only.
    host: str | None = Field(default=None, min_length=1, max_length=255, pattern=r"^[A-Za-z0-9.\-]+$")
    port: int | None = Field(default=None, ge=1, le=65535)
    dbname: str | None = Field(default=None, min_length=1, max_length=63, pattern=r"^[A-Za-z_][A-Za-z0-9_$]*$")
    username: str | None = Field(default=None, min_length=1, max_length=63, pattern=r"^[A-Za-z_][A-Za-z0-9_$]*$")
    ssl_mode: Literal["disable", "prefer", "require", "verify-ca", "verify-full"] | None = None
    password: SecretStr | None = Field(default=None, max_length=512)
    mode: Literal["read_only", "managed"] | None = None
    disabled: bool | None = None


class PlanIn(_B):
    grant_id: str = Field(min_length=1, max_length=32)
    kind: Literal["grant", "revoke"]
    target_role: str = Field(min_length=1, max_length=63, pattern=r"^[A-Za-z_][A-Za-z0-9_$]*$")


class DecisionIn(_B):
    approve: bool
    comment: str = Field(default="", max_length=1000)


class ExecuteIn(_B):
    confirm: bool
    confirm_text: str | None = Field(default=None, max_length=64)


@router.get("/connectors/capabilities")
def capabilities(_: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    return CAPABILITIES


@router.get("/connectors")
def list_connections(ctx: Ctx = Depends(current_ctx)) -> list[dict[str, Any]]:
    q = select(DbConnection).order_by(DbConnection.id)
    if not ctx.principal.sees_all:
        q = q.where(DbConnection.database_id.in_(ctx.principal.owned_db_ids or {"-"}))
    return [svc.connection_out(c) for c in ctx.db.scalars(q)]


@router.post("/connectors", status_code=201)
def create_connection(body: ConnectionIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    connector_probe_limiter.check(f"org:{ctx.principal.org_id}")
    c = svc.create_connection(
        ctx.db,
        ctx.principal,
        database_id=body.database_id,
        host=body.host,
        port=body.port,
        dbname=body.dbname,
        username=body.username,
        password=body.password.get_secret_value(),
        ssl_mode=body.ssl_mode,
        mode=body.mode,
    )
    return svc.connection_out(c)


@router.patch("/connectors/{connection_id}")
def update_connection(connection_id: int, body: ConnectionUpdate, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    c = svc.update_connection(
        ctx.db,
        ctx.principal,
        connection_id,
        password=body.password.get_secret_value() if body.password else None,
        mode=body.mode,
        disabled=body.disabled,
        target={"host": body.host, "port": body.port, "dbname": body.dbname, "username": body.username, "ssl_mode": body.ssl_mode},
    )
    return svc.connection_out(c)


@router.post("/connectors/{connection_id}/test")
def test_connection(connection_id: int, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    connector_probe_limiter.check(f"org:{ctx.principal.org_id}")  # bounds probing through connectors
    return svc.test_connection(ctx.db, ctx.principal, connection_id)


@router.post("/connectors/{connection_id}/discover")
def discover(connection_id: int, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    connector_probe_limiter.check(f"org:{ctx.principal.org_id}")  # bounds probing through connectors
    return svc.discover(ctx.db, ctx.principal, connection_id)


@router.get("/connector-operations")
def list_operations(ctx: Ctx = Depends(current_ctx)) -> list[dict[str, Any]]:
    q = select(ConnectorOperation).join(DbConnection).order_by(ConnectorOperation.id.desc()).limit(200)
    if not ctx.principal.sees_all:
        q = q.where(DbConnection.database_id.in_(ctx.principal.owned_db_ids or {"-"}))
    return [svc.operation_out(o) for o in ctx.db.scalars(q)]


@router.post("/connector-operations", status_code=201)
def plan(body: PlanIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    return svc.operation_out(
        svc.plan_operation(ctx.db, ctx.principal, grant_id=body.grant_id, kind=body.kind, target_role=body.target_role)
    )


@router.post("/connector-operations/{op_id}/decision")
def decide(op_id: int, body: DecisionIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    return svc.operation_out(svc.decide_operation(ctx.db, ctx.principal, op_id, approve=body.approve, comment=body.comment))


@router.post("/connector-operations/{op_id}/execute")
def execute(op_id: int, body: ExecuteIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    return svc.operation_out(svc.execute_operation(ctx.db, ctx.principal, op_id, confirm=body.confirm, confirm_text=body.confirm_text))


@router.post("/connector-operations/{op_id}/verify")
def verify(op_id: int, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    return svc.reverify(ctx.db, ctx.principal, op_id)
