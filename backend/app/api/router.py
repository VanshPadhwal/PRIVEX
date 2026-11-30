"""Top-level API router. Feature routers are added phase by phase."""

from fastapi import APIRouter

from app.api.routes import auth, governance, health

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(auth.admin)
api_router.include_router(governance.router)
