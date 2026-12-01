"""Top-level API router. Feature routers are added phase by phase."""

from fastapi import APIRouter

from app.api.routes import auth, connectors, emergency, governance, health, org, risk_audit

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(auth.admin)
api_router.include_router(governance.router)
api_router.include_router(risk_audit.router)
api_router.include_router(emergency.router)
api_router.include_router(connectors.router)
api_router.include_router(org.public)
api_router.include_router(org.router)
