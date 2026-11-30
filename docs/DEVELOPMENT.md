# PRIVEX development guide

## Prerequisites
- Node.js 20+ and npm (frontend)
- Python 3.12 and [uv](https://docs.astral.sh/uv/) (backend)
- Docker Desktop with Compose v2 (PostgreSQL; optional full stack)

## 1. Configuration
```bash
cp .env.example .env
```
Replace every `change-me` value. Generate secrets with:
```bash
python -c "import secrets; print(secrets.token_urlsafe(32))"
```
```bash
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```
`.env` is git-ignored. Never commit it.

## 2. PostgreSQL
```bash
docker compose up -d db
```
The database listens on `127.0.0.1:5432` only. Data persists in the `pgdata` volume.

## 3. Backend
```bash
cd backend
uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --reload --port 8000
```
- Liveness: `GET http://127.0.0.1:8000/api/health/live`
- Readiness (database reachable and migrations current): `GET /api/health/ready`
- Interactive API docs (development only): `http://127.0.0.1:8000/api/docs`

## 4. Frontend
```bash
npm install
npm run dev
```
Vite serves the SPA on `http://localhost:5173`.

## 5. Tests
Backend tests use the PostgreSQL container: each test gets a fresh database cloned from a migrated template.
```bash
cd backend
uv run pytest
```
Frontend logic checks:
```bash
npm run verify
```

## 6. Migrations
Create a migration after changing models:
```bash
cd backend
uv run alembic revision --autogenerate -m "describe the change"
```
Review the generated file before applying it. The test `test_models_match_migrations` fails if models and migrations drift apart.

## 7. Full stack in Docker
```bash
docker compose up -d --build
```
- SPA and API on `http://127.0.0.1:8080` (nginx proxies `/api`)
- API directly on `http://127.0.0.1:8000`
