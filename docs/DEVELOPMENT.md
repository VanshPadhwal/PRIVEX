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

### Accounts
There is no default administrator and no default password. Either:
- create a real administrator for an existing employee record: `uv run privex create-admin --email someone@example.org` (prompts for the password, or reads it from `--password-stdin`), or
- in demo mode only (`PRIVEX_DEMO_MODE=true`, non-production), load the fictional demo organisation into an empty database: `uv run privex seed-demo`. It generates a random password for each demo account and writes them to `backend/.demo-credentials` (git-ignored, local use only). Nothing prints them to the log or the UI.

## 4. Frontend
```bash
npm install
npm run dev
```
Vite serves the SPA on `http://localhost:5173` and forwards `/api` to `http://127.0.0.1:8000`, so the session cookie stays same-origin. Set `PRIVEX_API_URL` to forward elsewhere. `npm run preview` (port 4173) proxies the same way.

The SPA holds no authoritative data:
- It signs in with `POST /api/auth/login`; the session is an HttpOnly cookie the page script cannot read.
- It loads a snapshot scoped to the signed-in user from `GET /api/state`, sends every change to the API, refreshes after each change and polls every 15 seconds.
- The server decides every permission. Role checks in `src/services/authz.ts` only hide or disable controls the server would refuse anyway.
- LocalStorage keeps only display preferences (theme, sidebar). On start the SPA deletes the prototype's old `privex.state` and `privex.session` keys.
- If the API is unreachable the shell shows a retry screen instead of stale or invented data.

## 5. Tests
Backend tests use the PostgreSQL container: each test gets a fresh database cloned from a migrated template.
```bash
cd backend
uv run pytest
```
Frontend checks:
```bash
npm run typecheck
npm run lint
npm run verify
```
Backend lint and format:
```bash
cd backend
uv run ruff check app tests scripts
uv run ruff format --check app tests scripts
```
End-to-end workflow against a running deployment (demo data and the sample target database required):
```bash
cd backend
uv run python scripts/e2e_deployed.py --base http://127.0.0.1:8080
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
