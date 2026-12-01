"""HTTP middleware: request ids, access logging and security headers."""

from __future__ import annotations

import logging
import secrets
import time

from sqlalchemy.exc import InterfaceError, OperationalError
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from app.core.logging import request_id_var

log = logging.getLogger("privex.http")

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    # API responses are JSON; nothing may be framed, scripted or embedded from them.
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Cache-Control": "no-store",
}


class RequestContextMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, hsts: bool = False):  # type: ignore[no-untyped-def]
        super().__init__(app)
        self.hsts = hsts

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        incoming = request.headers.get("x-request-id", "")
        rid = incoming if incoming.isalnum() and len(incoming) <= 64 else secrets.token_hex(8)
        token = request_id_var.set(rid)
        start = time.perf_counter()
        try:
            response = await call_next(request)
        except (OperationalError, InterfaceError):
            # The database is unreachable or dropped the connection: a temporary outage, not a bug.
            log.error("database unavailable", extra={"method": request.method, "path": request.url.path, "rid": rid})
            response = JSONResponse(
                status_code=503,
                content={"error": {"code": "database_unavailable", "message": "PRIVEX cannot reach its database. Try again shortly."}},
                headers={"Retry-After": "10"},
            )
        except Exception:
            # Handle here rather than in FastAPI's catch-all handler (which runs outside this
            # middleware) so 500s also carry the security headers and the request id.
            log.exception("unhandled error", extra={"method": request.method, "path": request.url.path, "rid": rid})
            response = JSONResponse(
                status_code=500, content={"error": {"code": "internal_error", "message": "An unexpected error occurred."}}
            )
        finally:
            request_id_var.reset(token)
        for k, v in SECURITY_HEADERS.items():
            response.headers.setdefault(k, v)
        if self.hsts:
            response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
        response.headers["X-Request-ID"] = rid
        log.info(
            "request",
            extra={
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "ms": round((time.perf_counter() - start) * 1000, 1),
                "rid": rid,
            },
        )
        return response


MAX_BODY_BYTES = 1024 * 1024  # 1 MiB: far above any legitimate PRIVEX request


class BodySizeLimitMiddleware:
    """Rejects request bodies over ``max_bytes`` with 413 (declared Content-Length or streamed)."""

    def __init__(self, app, max_bytes: int = MAX_BODY_BYTES):  # type: ignore[no-untyped-def]
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope, receive, send):  # type: ignore[no-untyped-def]
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        for name, value in scope["headers"]:
            if name == b"content-length":
                try:
                    declared = int(value)
                except ValueError:
                    declared = self.max_bytes + 1
                if declared > self.max_bytes:
                    return await _too_large(send)
        received = 0

        async def limited_receive():  # type: ignore[no-untyped-def]
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.max_bytes:
                    from starlette.exceptions import HTTPException

                    raise HTTPException(status_code=413, detail="Request body too large.")
            return message

        return await self.app(scope, limited_receive, send)


async def _too_large(send) -> None:  # type: ignore[no-untyped-def]
    body = b'{"error":{"code":"payload_too_large","message":"Request body too large."}}'
    await send(
        {
            "type": "http.response.start",
            "status": 413,
            "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())],
        }
    )
    await send({"type": "http.response.body", "body": body})
