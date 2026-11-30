"""Top-level API router. Feature routers are added phase by phase."""

from fastapi import APIRouter

from app.api.routes import health

api_router = APIRouter()
api_router.include_router(health.router)
