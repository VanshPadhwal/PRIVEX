# Report 1: Project overview

Audit date: 9 December 2026. Audit only: no application code, data, migrations or deployment configuration were changed. The only files added are these reports in `docs/audit/`.

## Git baseline
| Item | Finding |
|---|---|
| Directory | `V:\DBMS` |
| Branch | `main` (no other local branches inspected as relevant) |
| HEAD | `fc4f4b7`, *Phase 12: TOTP MFA, sign-in policy, dual approval, revoke on expiry*. Present in history; no newer commits. |
| History | Phases 1–12 committed (`b735f98` … `fc4f4b7`); nothing pushed to a remote during this work |
| **Uncommitted work** | **23 modified and 16 untracked files**: the in-progress Phase 13 (database connector expansion). They were neither discarded nor committed during the audit. See below. |

### What the uncommitted Phase 13 tree contains
| Area | Files | State |
|---|---|---|
| Connector framework | `app/adapters/base.py` (options, `sanitize`, `Step`/`run_steps`/`PartialApplyError`), `services/connectors.py` (shared `run_operation`, health checks, engine options, MongoDB opt-in), `core/crypto.py` + `cli.py` (`rotate-keys`), `services/risk.py` (`connector_partial_state` rule), `jobs/registry.py` (`connector_health` job), models + migration `82c565016d41` | Written; 8 of 9 framework tests passed in one run on 1 Dec. The failing one was a test-fixture omission, since fixed but not re-run. **Migration not applied to the deployment.** |
| MySQL adapter | `app/adapters/mysql.py`, `tests/test_connector_mysql.py`, `deploy/target-mysql-init.sh`, compose profile `connectors-mysql` | Registered in the working tree. Last complete run: 8 passed / 5 failed, caused by a too-strict API pattern and test bugs, both fixed. The confirming re-run did not finish before the session ended. |
| SQL Server adapter | `app/adapters/mssql.py`, `tests/test_connector_mssql.py`, `deploy/target-mssql-*`, profile `connectors-mssql` | Written, **never executed**, not registered |
| Oracle adapter | `app/adapters/oracle.py`, `deploy/target-oracle-init.sh`, profile `connectors-oracle` | Written, no tests, not registered; image download was interrupted |
| MongoDB adapter | `app/adapters/mongodb.py`, `deploy/target-mongo-init.js`, profile `connectors-mongo` | Written, no tests, not registered |
| Frontend | `Connectors.tsx` (engine-aware form, health, execution log), `Organization.tsx` (MongoDB opt-in, health interval), types | Typecheck and lint clean; not checked in a browser |
| Docs | `docs/EXECUTION_CHECKLIST.md`, `docs/PHASE13_ARCHITECTURE.md` | Proposal and checklist |
| Dependencies | `pyproject.toml`/`uv.lock`: PyMySQL, pymssql, oracledb, pymongo | Installed locally |
| Local only (git-ignored) | `.env` gained generated passwords for the sample targets | Never printed |

**Risk:** the working tree mixes committed Phase 12 behaviour with unfinished Phase 13 code. Run the full suite before committing it or deploying from this tree.

## Architecture and stack
```
Browser SPA (React 18, TypeScript strict, Vite 6, Tailwind, React Router 6, Recharts, Motion)
   │  same-origin /api (nginx in Docker; Vite proxy in development)
   ▼
FastAPI (Python 3.12, Pydantic 2, SQLAlchemy 2, psycopg 3, Alembic, argon2-cffi, cryptography/Fernet, pyotp)
   │  runtime role privex_app (NOBYPASSRLS, not owner) · migrations as the owner role
   ▼
PostgreSQL 16: PRIVEX metadata, Row-Level Security per organisation, hash-chained audit
   │
   └─▶ governed databases through connectors (PostgreSQL committed; MySQL / SQL Server / Oracle / MongoDB uncommitted)
```
Background jobs run inside the API process under a PostgreSQL advisory lock, once per organisation.

## Project structure
```
V:\DBMS
├── src/                      React SPA
│   ├── api/                  typed API client (client.ts, actions.ts, connectors.ts, org.ts)
│   ├── components/           layout (AppShell, Sidebar, Topbar, AssistantPanel), common UI, charts, dialogs, tables, auth (MFA)
│   ├── context/              AppStore (server-backed state + legacy offline actions), UiContext (theme, toasts)
│   ├── data/mock/            demo organisation definitions; used by the seed export, offline checks and two runtime imports (see FRONTEND_AUDIT)
│   ├── hooks/ services/      presentation logic: permissions engine, explainer, risk (client parity), reports, assistant, search, roles
│   ├── pages/                one folder per module (16 routed pages + login/register/activate/reset/forgot)
│   └── motion/ styles/ types/ utils/
├── backend/
│   ├── app/api/routes/       auth, org, governance, risk_audit, emergency, connectors, health
│   ├── app/services/         business logic (auth, mfa, tenancy, governance, people, reviews, emergency, lifecycle, risk, remediation, recommendations, connectors, audit, snapshot, seed, purge, inventory, org_policy, …)
│   ├── app/adapters/         database connectors
│   ├── app/models/           SQLAlchemy models (43 tables)
│   ├── app/core/ app/db/     config, security, crypto, RBAC, middleware, rate limits; engine/session/tenant context; runtime role
│   ├── app/jobs/             scheduler and registry
│   ├── alembic/versions/     6 migrations (5 committed + 1 uncommitted)
│   ├── tests/                pytest against real PostgreSQL (156 collected; 129 committed)
│   └── scripts/e2e_deployed.py   deployed end-to-end checker
├── deploy/                   nginx config + headers, web Dockerfile, backup script, sample target init scripts
├── docs/                     architecture, security, API, tenancy, identity, testing, roadmap, checklist (+ audit/)
├── scripts/verify.ts         100 headless frontend logic checks
├── docker-compose.yml        db, api, web, target-pg (+ uncommitted target-mysql/mssql/oracle/mongo profiles)
└── backups/                  local database dumps (git-ignored)
```
`src/data/mock/` is the legacy prototype data source, and `createActions` in `AppStore.tsx` is the legacy offline action layer. The running app uses neither for governance data: it uses `createApiActions`. Both remain for `scripts/verify.ts` and the seed export. This is dead code for the runtime app, kept for tests (see FRONTEND_AUDIT).

## Deployment status
| Check (9 Dec) | Result |
|---|---|
| Docker engine | **Not running** (`dockerDesktopLinuxEngine` pipe not found). The audit did not start it. |
| Deployment at http://127.0.0.1:8080 | **Unreachable during the audit, so its current state is unverified.** It was last verified on 1 Dec at commit `fc4f4b7`: migration `7663f3becad6`, deployed E2E 64/64, live checks 20/20. |
| Live data | Three workspaces at the last check: `veridian-demo`, `probe-49788e` and `northwind-analytics`, the last two being test workspaces created during verification. Backups: `backups/privex-20261201T130019Z.dump`, `privex-20261201T142041Z.dump`. |
| Images present (last seen) | `mysql:8.4` and `mongo:7` downloaded, plus `mcr.microsoft.com/mssql/server:2022-latest`; `gvenzl/oracle-free:23-slim` interrupted |
| Leftovers | One empty disposable test database (`privex_m_5bf3c2d101fd`) on the development PostgreSQL server, from an interrupted migration test; the sample MySQL container and its volume `target_mysql` |
