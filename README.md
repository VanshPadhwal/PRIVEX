# PRIVEX

**Intelligent Database Access Governance**
*Secure access. Smarter permissions. Complete visibility.*

PRIVEX helps organisations understand, control, monitor and govern access to their databases:
- effective-permission visibility across groups and nested roles;
- request and approval workflows;
- just-in-time and break-glass access;
- explainable risk detection and least-privilege recommendations;
- access reviews;
- a tamper-evident audit trail.

Approved changes can be applied to real PostgreSQL databases through a separately approved, confirmed and verified connector operation.

PRIVEX is **multi-tenant**: each organisation gets its own workspace. PostgreSQL Row-Level Security isolates the data, and each workspace has its own audit chain ([docs/TENANCY.md](docs/TENANCY.md)). The commercial roadmap and its status are in [docs/COMMERCIAL_ROADMAP.md](docs/COMMERCIAL_ROADMAP.md).

> **Status.** PRIVEX is a full-stack application with a FastAPI + PostgreSQL backend, server-side authentication and authorisation, and a React SPA. It is tested (see [Testing](#testing)) but has **not** had an independent security review or load test. **Passing tests does not make it production-secure.** See [Security](#security) and [DEPLOYMENT.md](docs/DEPLOYMENT.md#before-production).

---

## Quick start (development, with demo data)

Requirements:
- Node.js 20+ and npm;
- Python 3.12 with [uv](https://docs.astral.sh/uv/);
- Docker Desktop (for PostgreSQL).

```sh
cp .env.example .env                                  # then replace every change-me value (see docs/DEVELOPMENT.md)
docker compose up -d db                               # PostgreSQL on 127.0.0.1:5432
cd backend && uv sync && uv run alembic upgrade head
uv run privex seed-demo                               # demo mode only: fictional organisation + demo accounts
uv run uvicorn app.main:app --port 8000               # API on http://127.0.0.1:8000
```
In a second terminal, from the repository root:
```sh
npm install
npm run dev                                           # http://localhost:5173 (proxies /api to :8000)
```
Sign in with one of the generated demo accounts, or open `/register` to create a new, empty workspace. `seed-demo` writes random passwords to `backend/.demo-credentials`, a git-ignored file. The passwords are never printed and there is no default password. [DEMO_GUIDE.md](DEMO_GUIDE.md) has a scripted walkthrough.

**Full stack in containers:** `docker compose up -d --build` serves the SPA and API on http://127.0.0.1:8080. For production installation, configuration, TLS and the first administrator, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Architecture

```
React SPA (Vite, TypeScript)  ──/api, same origin──▶  FastAPI  ──▶  PostgreSQL 16 (PRIVEX data, hash-chained audit)
  presentation only:                                   │  auth, sessions, CSRF, authorisation
  session cookie is HttpOnly,                          │  governance services, risk engine, jobs
  LocalStorage holds UI prefs only                     └──▶  governed databases via connectors (PostgreSQL implemented)
```

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript 5 (strict), Vite 6, Tailwind CSS 3, React Router 6, Recharts, Motion |
| API | FastAPI, Pydantic 2, SQLAlchemy 2, psycopg 3, Alembic, Argon2id (argon2-cffi), Fernet (cryptography) |
| Data | PostgreSQL 16. All governance data lives here; the audit trail is append-only (trigger) and hash-chained. |
| Deployment | Docker Compose: `db`, `api` (non-root; migrations as owner, runtime as least-privileged `privex_app`; health checks), `web` (nginx with security headers) |

More detail: [BACKEND_ARCHITECTURE.md](docs/BACKEND_ARCHITECTURE.md) · [DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) · [SYSTEM_DESIGN.md](SYSTEM_DESIGN.md) (permission model and workflows).

## Features

| Module | What it does |
|---|---|
| **Overview** | Dashboard of people, assets, grants, pending requests, expiring access and risk, computed from server data |
| **Access Explorer** | Effective access by person or database, the visual inheritance graph, what-if simulation, least-privilege recommendations |
| **People & Teams** | Directory, groups, nested roles, Joiner / Mover / Leaver with before/after comparison. Leavers lose access and sign-in. |
| **Database Inventory** | Governed assets on PostgreSQL, MySQL, SQL Server, Oracle and MongoDB, down to classified columns |
| **Access Requests / Approvals** | Self-service requests with explanation and impact preview. Owner or admin decisions; nobody approves their own. |
| **Temporary Access** | Time-bound grants, expiry warnings, extensions and automatic expiry (background job) |
| **DB Connectors** | Real PostgreSQL connections. Plan (SQL preview) → approve (not the planner) → confirmed execute → verify → drift re-check. |
| **Risk Center** | Twelve explainable detection rules, reconciliation, notes, remediation with impact preview |
| **Access Reviews** | Certification campaigns with keep / revoke / modify decisions |
| **Emergency Access** | Break-glass access: on-call responders activate immediately, others need approval. At most 8 hours, mandatory post-incident review. |
| **Audit Trail** | Append-only, hash-chained log with filtering, export and chain verification |
| **Reports** | Eight governance reports with CSV export |
| **Organisation & members** | Self-service workspace registration, invitations with one-time activation links, six built-in roles (owner, administrator, DB administrator, security officer, auditor, employee) plus custom roles, tenant policy settings, plan usage limits, deletion with a 30-day retention period |
| **Settings** | Appearance, account and password, sign out everywhere, organisation, members, audit-chain verification |

## What is real and what is not

| Area | Status |
|---|---|
| Sign-in, sessions, password reset, account activation | **Real.** Argon2id hashes, HttpOnly session cookie, CSRF protection, lockout and throttling |
| Authorisation | **Real, server-side.** The browser only hides controls. |
| Multi-tenancy | **Real.** Enforced by PostgreSQL Row-Level Security under a non-owner runtime role; covered by adversarial tests |
| Plans and billing | Plans set **usage limits only**. Billing and payments are **not implemented**. |
| Governance data, workflows, jobs, risk engine | **Real.** Persisted in PostgreSQL, enforced by the API, audited |
| Audit trail | **Real.** Append-only and hash-chained. Tamper-*evident*, not tamper-proof; see [BACKUP_RECOVERY.md](docs/BACKUP_RECOVERY.md#audit-integrity). |
| Changes to PostgreSQL databases | **Real**, only through approved and confirmed connector operations, verified by reading privileges back |
| MySQL, SQL Server, Oracle, MongoDB connectors | **Designed, not implemented** ([ADAPTER_DESIGNS.md](docs/ADAPTER_DESIGNS.md)); the API refuses them |
| Demo organisation, usage statistics, demo clock | **Demo data**, labelled. Available only with `PRIVEX_DEMO_MODE=true`, never in production. |
| Email delivery | **Not implemented.** Password-reset links are printed to the dev console only; administrators issue activation links in the UI. |
| MFA | **Real.** TOTP (RFC 6238, `pyotp`) with single-use recovery codes, replay protection, organisation-wide enforcement and admin reset ([IDENTITY.md](docs/IDENTITY.md)) |
| SSO (OIDC / SAML), passkeys | **Not implemented** (planned; needs a test identity provider) |
| Expiry of access | **Real in the database too.** On managed PostgreSQL connections, expired grants are revoked and verified automatically; failures raise a critical finding. |
| PRIVEX Assistant | Deterministic keyword answers over local data; not a language model |

## Security

Implemented controls:
- **Authentication.** Argon2id hashing. Opaque session tokens, stored only as hashes. HttpOnly, SameSite and (in production) Secure cookies. 30-minute idle and 12-hour absolute timeouts.
- **Abuse limits.** Account lockout, per-IP sign-in throttling and write rate limits.
- **CSRF and origin checks.** Double-submit CSRF token and Origin check.
- **Authorisation.** Server-side for every operation. No self-approval, enforced in the services and by database CHECK constraints. Row locks for concurrent decisions.
- **Input handling.** Strict input validation (unknown fields rejected), a 1 MiB body limit, identifier validation and driver-quoted SQL. No arbitrary SQL is accepted.
- **Secrets.** Connector secrets encrypted at rest (Fernet, rotatable) and never returned.
- **HTTP hardening.** Security headers and CSP on API and SPA. Client IPs taken only from the trusted proxy. Generic 500s with request IDs. Production configuration refuses placeholder secrets, demo mode and insecure cookies.
- **Audit.** Append-only, hash-chained audit trail with verification.

Details: [SECURITY_ARCHITECTURE.md](docs/SECURITY_ARCHITECTURE.md), [AUTHENTICATION.md](docs/AUTHENTICATION.md), [AUTHORIZATION_MATRIX.md](docs/AUTHORIZATION_MATRIX.md).

Known gaps before production use: no independent review or penetration test, no SSO (OIDC/SAML) or passkeys, no email provider, per-process write rate limits, and a moderate React Router advisory accepted with mitigation. The full list is in [DEPLOYMENT.md](docs/DEPLOYMENT.md#before-production) and [TESTING.md](docs/TESTING.md).

## Testing

```sh
cd backend && uv run pytest                                  # API, services, security, migrations, DB role, connector (real PostgreSQL)
cd backend && uv run ruff check app tests scripts                    # backend lint
npm run typecheck && npm run lint && npm run verify && npm run build
cd backend && uv run python scripts/e2e_deployed.py          # full workflow against a running deployment (see docs/TESTING.md)
```
What is covered, the latest results, and what is not covered: [docs/TESTING.md](docs/TESTING.md).

## Documentation

| Document | Contents |
|---|---|
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Local setup, migrations, tests |
| [docs/TENANCY.md](docs/TENANCY.md) | Multi-tenancy: isolation model, roles, organisation lifecycle, operator commands |
| [docs/IDENTITY.md](docs/IDENTITY.md) | Two-factor authentication, sign-in policy, sessions, dual approval, automatic revocation on expiry |
| [docs/COMMERCIAL_ROADMAP.md](docs/COMMERCIAL_ROADMAP.md) | Engineering assessment and phase-by-phase roadmap with status |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Installation, configuration reference, TLS/proxies, operations, pre-production checklist |
| [docs/BACKUP_RECOVERY.md](docs/BACKUP_RECOVERY.md) | Backups, tested restore procedure, audit-chain anchoring |
| [docs/API.md](docs/API.md) | Endpoint reference and conventions |
| [docs/TESTING.md](docs/TESTING.md) | Test strategy, coverage, results, dependency audit |
| [docs/SECURITY_ARCHITECTURE.md](docs/SECURITY_ARCHITECTURE.md) | Threat model and controls |
| [docs/AUTHENTICATION.md](docs/AUTHENTICATION.md) · [docs/AUTHORIZATION_MATRIX.md](docs/AUTHORIZATION_MATRIX.md) | Identity and permissions |
| [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) | PRIVEX's own schema |
| [docs/DATABASE_ADAPTERS.md](docs/DATABASE_ADAPTERS.md) · [docs/ADAPTER_DESIGNS.md](docs/ADAPTER_DESIGNS.md) | PostgreSQL connector; designs for other engines |
| [docs/BACKEND_ARCHITECTURE.md](docs/BACKEND_ARCHITECTURE.md) | Backend structure and background jobs |
| [DEMO_GUIDE.md](DEMO_GUIDE.md) | Scripted demonstration and QA log |
| [SYSTEM_DESIGN.md](SYSTEM_DESIGN.md) · [DESIGN_DECISIONS.md](DESIGN_DECISIONS.md) · [REQUIREMENTS.md](REQUIREMENTS.md) | Domain model, decisions, requirements |

## Project structure

```
├── backend/                 FastAPI application
│   ├── app/                   api/ (routes), services/, models/, adapters/ (connectors), jobs/, core/ (config, security, logging)
│   ├── alembic/               Database migrations
│   └── tests/                 pytest suite (runs against real PostgreSQL)
├── src/                     React SPA
│   ├── api/                   Typed API client
│   ├── context/               Store (server-backed), UI context
│   ├── pages/                 One folder per module
│   ├── services/              Presentation logic (explainer, permissions, reports); authz.ts is presentation hints only
│   └── components/            Layout, UI kit, charts, dialogs
├── deploy/                  nginx config, security headers, web Dockerfile, backup script, sample target DB
├── docs/                    Documentation
├── scripts/                 verify.ts (frontend checks), export-seed.ts (demo seed)
└── docker-compose.yml
```

## Demo organisation

The fictional company *Veridian Finserv* has 20 people in 5 departments, 8 databases on 5 engines, 15 roles, 10 groups and 31 grants, with requests, findings and audit events.
- It is loaded only by `privex seed-demo`, in demo mode, into an empty database.
- Its usage statistics, such as last-used times and query counts, are fixtures, not observed activity.
