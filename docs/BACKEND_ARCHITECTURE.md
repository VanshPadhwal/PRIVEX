# PRIVEX backend architecture

Status: **implemented**. All ten phases in section 5a are complete. Section 1 records the browser-only starting point before the migration; the remaining sections describe the current system. Commits: Phase 1 b735f98, 2 8025bd2, 3 0ddbedc, 4 433c88a, 5 713fdb2, 6 5fadecf, 7 cd984b9, 8 b991b01, 9 5904e0c; Phase 10 is the final security, deployment and documentation commit.

## 1. Starting point before the migration (inspected 30 Nov 2026)

| Area | Before the migration |
|---|---|
| Frontend | React 18 + TypeScript + Vite, code-split routes, hybrid/light/dark themes, Motion |
| State | One `AppState` object in `localStorage['privex.state']`, mutated by 24 actions in `src/context/AppStore.tsx` |
| Business logic | Browser-side services: `permissions.ts` (effective access, nested roles), `risk.ts` (9 detection rules), `remediation.ts`, `recommendations.ts`, `impact.ts`, `reports.ts`, `engines.ts` (SQL text only) |
| Identity | Persona picker; `privex.session = "1"` flag |
| Authorisation | `authz.ts` rules, checked in the UI and the store — all client-side |
| Audit | Array in LocalStorage, sequential ids, no integrity protection |
| Time | Simulated clock offset; a 15 s browser timer processes expiry |
| Tests | `scripts/verify.ts` — 93 checks of store logic in Node |

Tooling available on the development machine: Python 3.12 (uv), Docker 29 with Compose v5. No local PostgreSQL install — PostgreSQL runs in Docker.

## 2. Target architecture

```
Browser (React SPA)  ──HTTPS, cookie session + CSRF header──▶  FastAPI (uvicorn)
   typed API client                                              │
   UI preferences only in LocalStorage                           ├── services (authz, governance, risk, audit, …)
                                                                 ├── repositories (SQLAlchemy 2)
                                                                 ├── background scheduler (expiry, reviews, risk)
                                                                 └── database adapters ──▶ governed databases
                                                                       (PostgreSQL first)
                                         PostgreSQL 16 (PRIVEX metadata, audit chain, sessions)
```

Repository layout:

```
backend/
  pyproject.toml           uv-managed project (Python 3.12)
  alembic.ini, alembic/    migrations
  app/
    main.py                app factory, middleware, routers
    core/                  config (pydantic-settings), logging, security (Argon2id, tokens), errors, rate limiting
    db/                    engine, session, base
    models/                SQLAlchemy models (one module per aggregate)
    schemas/               Pydantic request/response models (explicit fields → no mass assignment)
    repositories/          data access
    services/              business logic ported from the TypeScript services
    api/                   routers + dependencies (current user, CSRF, permission guards)
    adapters/              database connector framework (postgres first)
    jobs/                  scheduled, idempotent background jobs
    seed/                  demo data loader (exported from the existing TypeScript seed)
    cli.py                 admin bootstrap, password set, demo seed
  tests/                   pytest (real PostgreSQL via Docker)
docker-compose.yml         postgres, backend, frontend (dev) ; prod override
.env.example               placeholders only
```

## 3. Key decisions

1. **Keep existing identifiers.** Entities keep their human-readable ids (`E001`, `DB01`, `A12`, `REQ-1001`, `RSK-005`, `EVT-10001`). New ids are generated from PostgreSQL sequences in the same formats, so the frontend, reports and documentation stay consistent.
2. **Server is the source of truth; the frontend keeps its derived views.** The browser receives a permission-scoped snapshot shaped like the existing `AppState` and sends commands to action endpoints. Pure read-side calculations already in the frontend (charts, reports, explanations) keep working on server data; every mutation, authorisation decision, risk detection and expiry runs on the server.
3. **Identity vs directory.** `employees` is the organisation directory (including shared/service accounts). `user_accounts` holds credentials for humans who sign in, 1:1 with an employee. The application role (`governance_admin` or `employee`) lives on the account; *database owner* is derived from `database_owners`, never from the client.
4. **Cookie sessions.** Opaque random session token in an `HttpOnly`, `SameSite=Lax` (Strict in production), `Secure` (production) cookie; only its SHA-256 hash is stored. Double-submit CSRF token required on every unsafe method. Sessions have idle and absolute timeouts and can be revoked individually or all at once.
5. **Argon2id** (argon2-cffi defaults, tunable) for passwords; no default or seeded administrator password. The first administrator is created with a CLI that prompts for the password.
6. **Brute-force protection.** Failed attempts are recorded per account and per client address; accounts lock temporarily after repeated failures; login and reset endpoints are rate-limited.
7. **Append-only, hash-chained audit.** Each event stores `seq`, `prev_hash` and `hash = SHA-256(canonical JSON of the event + prev_hash)`. A database trigger rejects `UPDATE`/`DELETE` on `audit_events`. A verification endpoint recomputes the chain. Limits are documented in `SECURITY_ARCHITECTURE.md`.
8. **Background jobs in the backend.** A single scheduler loop (guarded by a PostgreSQL advisory lock so only one instance runs jobs) handles expiry, emergency expiry, review deadlines, risk reassessment and notifications. Every job is idempotent: it selects rows by state and updates them with state predicates, so a retry does nothing twice.
9. **SQL generation ≠ execution.** Connector operations go through `planned → approved → executed → verified` (or `failed`) records. Only PRIVEX-generated grant/revoke statements built from validated identifiers are executed; arbitrary SQL is never accepted.
10. **Demo data is labelled.** The demo seed is exported from the existing TypeScript seed (`createSeedState()`), loaded by `privex seed-demo`, and marked as demo data. Usage telemetry (`activity`, last-used dates) is seeded, not observed, and the UI keeps saying so.
11. **Demo clock.** The simulated clock remains available only when `PRIVEX_DEMO_MODE=true`, only to administrators, and every change is audited. Production deployments run on real time.

## 4. Entity mapping (TypeScript → PostgreSQL)

| TypeScript | Tables |
|---|---|
| `Department` | `departments`, `department_baseline_groups` |
| `Employee` (+ `ActivityProfile`) | `employees`, `employee_activity` (demo telemetry) |
| — (new) | `user_accounts`, `sessions`, `login_attempts`, `auth_tokens` (activation / password reset) |
| `Group` (teams) | `groups`, `group_members`, `group_roles` |
| `Role` | `governance_roles`, `role_parents` (nesting), `employee_roles` |
| `DatabaseAsset` | `databases`, `database_owners`, `db_schemas`, `db_tables`, `db_columns` |
| `PermissionAssignment` | `access_grants` (privileges as a checked `text[]`) |
| `ExtensionRequest` | `grant_extensions` |
| `AccessRequest` | `access_requests`, `approval_records` |
| `RiskFinding` | `risk_findings`, `risk_finding_notes`, `risk_finding_grants`, `risk_remediations`, `risk_finding_history` |
| `ReviewCampaign` / `ReviewItem` | `review_campaigns`, `review_items` |
| `EmergencyAccess` | `emergency_sessions`, `emergency_actions` |
| `AuditEvent` | `audit_events` (hash chained) |
| `AppNotification` | `notifications` (per recipient) |
| `DailyActivity` | `activity_daily` (demo telemetry) |
| — (new) | `db_connections`, `connector_operations`, `system_settings` |

## 5. Store action → API mapping

| `AppStore` action | Endpoint (all under `/api`) | Authorisation (server) |
|---|---|---|
| `submitRequest` | `POST /requests` | self (or admin on behalf) |
| `cancelRequest` | `POST /requests/{id}/cancel` | requester or admin |
| `decideRequest` | `POST /requests/{id}/decision` | owner of DB or admin, never self |
| `revokeAssignment` | `POST /grants/{id}/revoke` | holder, DB owner or admin |
| `modifyAssignment` | `POST /grants/{id}/modify` | admin |
| `requestExtension` | `POST /grants/{id}/extensions` | holder or admin |
| `decideExtension` | `POST /extensions/{id}/decision` | DB owner or admin, never self |
| `setTimeOffset` | `PUT /system/demo-clock` | admin, demo mode only |
| `updateFindingStatus`, `addFindingNote`, `remediateFinding`, `runScan` | `/risks/...` | admin |
| `reviewDecision`, `createCampaign` | `/reviews/...` | campaign reviewer / admin |
| `activateEmergency`, `revokeEmergency`, `logEmergencyAction`, `completeEmergencyReview` | `/emergency/...` | see authorisation matrix |
| `onboardEmployee`, `transferEmployee`, `offboardEmployee`, `setEmployeeStatus`, `changeMembership` | `/people/...` | admin |
| `applyRecommendation`, `dismissRecommendation` | `/recommendations/...` | admin |
| `markNotificationRead(All)` | `/notifications/...` | recipient |
| `setCurrentUser` | **removed** — identity comes from the session | — |
| `tick` | server scheduler | system |

## 5a. Phase plan

1. Inspection and architecture (this document).
2. Backend foundation: project, config, logging, PostgreSQL in Docker, models, first migration, health checks.
3. Authentication (Argon2id, sessions, CSRF, lockout, reset/activation tokens) and server-side authorisation.
4. Governance services and APIs: requests, approvals, grants, extensions, reviews, JML, recommendations, effective permissions.
5. Risk engine port (9 rules) with history; hash-chained audit with verification.
6. Break-glass sessions and background jobs.
7. PostgreSQL connector: encrypted secrets, connection test, permission discovery, planned/approved/executed/verified grant operations.
8. Frontend integration: typed API client, real sign-in, API-backed store, loading/error/session-expiry states.
9. Adapter designs for MySQL, SQL Server, Oracle and MongoDB with a capability matrix; unsupported operations refused explicitly.
10. Security review, negative tests, documentation and deployment configuration.

## 6. Background jobs (Phase 6)
The API process starts a scheduler (`PRIVEX_JOBS_ENABLED`, every `PRIVEX_JOB_INTERVAL_SECONDS`).
- A PostgreSQL advisory lock ensures only one replica runs jobs at a time.
- Each job runs in its own transaction and is recorded in `job_runs`.
- A failing job is logged and retried on the next tick without blocking the others.

| Job | What it does | Idempotency |
|---|---|---|
| `grant_expiry` | Expiry warnings and expirations of temporary grants; ends break-glass sessions whose grant expired | Selects `status='active'` rows; notifications use dedupe keys |
| `emergency_expiry` | Safety net: closes active sessions past `expires_at` | Selects `status='Active' AND expires_at <= now` |
| `request_sla` | Expires access requests pending longer than 7 days | Selects `status='Pending'` |
| `review_deadlines` | Due-soon and overdue reminders for review campaigns | `deadline_notified` flag plus dedupe keys |
| `risk_reassessment` | Re-runs all risk rules and reconciles findings | Reconciliation is a no-op when nothing changed |
| `housekeeping` | Prunes old login attempts, sessions and tokens (never audit events) | Deletes by age |

Run every job once from the command line:
```bash
uv run privex run-jobs
```
