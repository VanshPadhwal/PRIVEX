# PRIVEX: project report

**Intelligent Database Access Governance**. College project submission, December 2026.

This report describes the application as it is implemented and tested in this repository. Anything designed but not built is marked as such in [Limitations](#14-limitations).

## Contents

1. [Project overview](#1-project-overview)
2. [Problem statement](#2-problem-statement)
3. [Objectives](#3-objectives)
4. [Features and modules](#4-features-and-modules)
5. [Technology stack](#5-technology-stack)
6. [System architecture](#6-system-architecture)
7. [Database ER diagram](#7-database-er-diagram)
8. [Database schema explanation](#8-database-schema-explanation)
9. [Authentication and security](#9-authentication-and-security)
10. [Installation and setup](#10-installation-and-setup)
11. [Demonstration flow](#11-demonstration-flow)
12. [Screenshots](#12-screenshots)
13. [Testing results](#13-testing-results)
14. [Limitations](#14-limitations)
15. [Future scope](#15-future-scope)

---

## 1. Project overview

PRIVEX is a full-stack web application that helps an organisation answer three questions about its databases:

- **Who can access what, and why?** It shows effective access per person or per database, following group memberships and nested roles back to their origin.
- **Is the access still justified?** Requests are approved by the right person, temporary grants expire, access is reviewed in campaigns, and twelve explainable rules flag risky access.
- **What happened, and can we prove it?** Every action goes into a hash-chained, append-only audit log that can be verified.

Approved access can be applied to a real PostgreSQL database through a **connector**. A planned change becomes a real `GRANT`/`REVOKE` only after a second person approves it and an explicit confirmation. PRIVEX then reads the privileges back to verify them.

PRIVEX is multi-tenant: each organisation gets its own workspace, isolated by PostgreSQL Row-Level Security.

## 2. Problem statement

In most organisations, database access accumulates over time:

- **No single view.** Permissions are granted directly, through groups and through nested roles, so nobody can easily say who can read a sensitive table.
- **No expiry.** Temporary access is granted for an incident and never removed. People who change role keep their old access, and leavers' accounts remain.
- **Weak trail.** Approvals happen in chat or email, with no reliable record of who approved what.
- **Laborious audits.** Proving least privilege to an auditor means spreadsheets and manual queries per database engine.

The result is excessive, unreviewed access to sensitive data. That is a common root cause of data breaches and compliance findings.

## 3. Objectives

| # | Objective | How PRIVEX meets it |
|---|---|---|
| O1 | Make effective database access visible and explainable | Active Grants (by person, by database), inheritance paths, permission explainer |
| O2 | Control how access is granted | Request → approval workflow; nobody approves their own request; optional second approver |
| O3 | Limit access in time | Temporary grants with expiry warnings and automatic expiry; break-glass access of at most 8 hours with mandatory review |
| O4 | Detect and remediate risky access | Twelve explainable detection rules; risk findings with remediation and impact preview |
| O5 | Keep access justified over time | Access review campaigns (keep / revoke / modify) |
| O6 | Provide trustworthy evidence | Append-only, hash-chained audit log with verification; eight reports with CSV export |
| O7 | Be secure by design | Argon2id, MFA, server-side RBAC, CSRF, rate limits, Row-Level Security, SSRF-safe connectors |
| O8 | Be usable by non-specialists | Clear navigation by task, Ctrl K command palette, explanations, empty and error states, responsive layout |

## 4. Features and modules

Navigation follows the sidebar sections. A page is shown only if the signed-in user's role can use it; the server enforces every rule regardless.

| Section | Page | What it does |
|---|---|---|
| Overview | **Dashboard** | Security posture, open findings, KPIs (people, databases, grants, pending approvals, expiring access), 14-day activity trend, pending approvals, expiring access, recent events, quick actions |
| Access Management | **Access Requests** | Request SELECT/INSERT/… on a database, schema or table, with duration and justification. Validation and impact preview. |
| | **Approvals** | Decide with full context: what is asked, what the requester already holds, what changes. Optional second approver for privileged or production access. |
| | **Active Grants** | Effective access by person or by database, with inheritance graph and what-if simulation; temporary grants with countdowns, extension and revocation; least-privilege recommendations |
| | **Access Reviews** | Certification campaigns per department and reviewer: keep, revoke or modify each item |
| | **Emergency Access** | Break-glass access: on-call staff activate immediately, others need approval. At most 8 hours, mandatory post-incident review. |
| Infrastructure | **Database Connections** | Real PostgreSQL connections: test, discover roles and privileges, plan a change (SQL preview), approve (not the planner), execute with confirmation, verify, re-check for drift |
| | **Database Inventory** | Governed databases on five engines, with owner, environment, sensitivity and criticality |
| | **Schemas & Tables** | Searchable catalogue of every schema, table and column, with sensitive columns flagged |
| Security | **Risk Monitoring** | Findings from twelve rules (former employees with access, dormant accounts, separation-of-duties conflicts, excessive privileges, unusual volume, …), with notes, status and remediation |
| | **Policies** | Organisation access policy (justification length, privileged and emergency limits, second approver, MFA requirement, IP allow-list, password length) and the read-only risk-detection thresholds |
| Audit & Reports | **Audit Logs** | Filterable audit trail, CSV export, hash-chain verification |
| | **Reports** | Eight reports (effective access, privileged accounts, exposure, temporary and expired access, reviews, risk) with CSV export and print layout |
| Administration | **People & Teams** | Directory, departments, groups, database roles, and Joiner / Mover / Leaver with before/after comparison |
| | **Users & Roles** | Sign-in accounts, invitations with one-time activation links, built-in and custom roles, session and MFA reset |
| | **Organisation** | Workspace name, plan limits, deletion with a 30-day retention period |
| | **Connector Destinations** | Owner approval of the exact database hosts, ports and engines PRIVEX may connect to |
| Account | **Settings** | Appearance (hybrid, light or dark), password, two-factor authentication with recovery codes, active sessions, sign-in history |

Across the whole application:

- **Ctrl K / Cmd K command palette.** Jump to any permitted page, run a permitted action, or search people, databases, tables, roles, requests and findings.
- **Notifications.** Expiries, approvals and new risks.
- **PRIVEX Assistant (Ctrl J).** Deterministic answers from governance data; not a language model.
- **Design.** Warm minimalism: porcelain and graphite neutrals, a deep-forest accent, self-hosted Inter, pill controls, and light, hybrid and dark modes ([DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)).
- **Motion.** Page transitions, spring-animated navigation and tabs, skeleton loading, animated charts and counters, modal and toast transitions, plus restrained depth effects: magnetic primary buttons, a tilting dashboard panel, sign-in parallax and floating tiles. All of it respects *prefers-reduced-motion*.

## 5. Technology stack

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript 5 (strict), Vite 6, Tailwind CSS 3, React Router 6, Recharts, Motion (Framer Motion), lucide icons |
| Backend | Python 3.12, FastAPI, Pydantic 2, SQLAlchemy 2, Alembic, psycopg 3, argon2-cffi (Argon2id), cryptography (Fernet), pyotp (TOTP) |
| Database | PostgreSQL 16 with Row-Level Security, CHECK constraints, triggers (append-only audit) |
| Deployment | Docker Compose: `db`, `api` (non-root, least-privileged runtime role), `web` (nginx with security headers), optional sample target databases |
| Quality | pytest (against real PostgreSQL), ruff, TypeScript compiler, ESLint, a 100-check frontend logic suite, headless-browser screenshots |

## 6. System architecture

```mermaid
flowchart LR
  subgraph Browser
    SPA["React SPA<br/>(presentation only;<br/>HttpOnly session cookie)"]
  end
  subgraph PRIVEX["PRIVEX (Docker network 172.28.0.0/24)"]
    WEB["nginx (web)<br/>static SPA + security headers"]
    API["FastAPI (api)<br/>auth · sessions · CSRF · RBAC<br/>governance services · risk engine<br/>background jobs · connectors"]
    DB[("PostgreSQL 16 (db)<br/>PRIVEX data · Row-Level Security<br/>hash-chained audit")]
  end
  subgraph Targets["Customer databases (separate network)"]
    T1[("Governed PostgreSQL<br/>sample target")]
  end
  SPA -- "HTTPS /api (same origin)" --> WEB
  WEB -- "/api proxy" --> API
  API -- "runtime role privex_app<br/>(NOBYPASSRLS)" --> DB
  API -- "approved destinations only;<br/>DNS re-checked, IP pinned, TLS verified" --> T1
```

How a request is processed:

1. **Authenticate.** The session cookie is checked against its stored hash; the CSRF token is checked on writes.
2. **Bind the tenant.** The user's organisation is set for the transaction (`set_config('privex.org_id', …, true)`, transaction-local), so PostgreSQL RLS hides every other tenant's rows.
3. **Authorise.** Role and ownership are checked in the service layer.
4. **Act and audit.** The change and its audit event are committed in the same transaction.

Background jobs run per organisation every 30 seconds: expiry and automatic revocation, approval SLAs, review deadlines, risk reassessment, destination backfill and housekeeping.

## 7. Database ER diagram

The core entities (44 tables in total; every tenant table also has `org_id → organizations`, omitted for clarity):

```mermaid
erDiagram
  ORGANIZATIONS ||--o{ USER_ACCOUNTS : has
  ORGANIZATIONS ||--o{ EMPLOYEES : has
  ORG_ROLES |o--o{ USER_ACCOUNTS : "custom role"
  USER_ACCOUNTS }o--|| EMPLOYEES : "signs in as"
  USER_ACCOUNTS ||--o{ SESSIONS : opens
  USER_ACCOUNTS ||--o{ MFA_RECOVERY_CODES : holds
  DEPARTMENTS ||--o{ EMPLOYEES : employs
  EMPLOYEES ||--o{ GROUP_MEMBERS : "member of"
  GROUPS ||--o{ GROUP_MEMBERS : contains
  GROUPS ||--o{ GROUP_ROLES : holds
  GOVERNANCE_ROLES ||--o{ GROUP_ROLES : "granted to"
  GOVERNANCE_ROLES ||--o{ ROLE_PARENTS : "inherits"
  DATABASES ||--o{ DB_SCHEMAS : contains
  DB_SCHEMAS ||--o{ DB_TABLES : contains
  DB_TABLES ||--o{ DB_COLUMNS : contains
  DATABASES ||--o{ DATABASE_OWNERS : "owned by"
  EMPLOYEES ||--o{ ACCESS_REQUESTS : raises
  DATABASES ||--o{ ACCESS_REQUESTS : "requested on"
  ACCESS_REQUESTS |o--o| ACCESS_GRANTS : produces
  DATABASES ||--o{ ACCESS_GRANTS : "granted on"
  ACCESS_GRANTS ||--o{ GRANT_EXTENSIONS : extended
  EMERGENCY_SESSIONS |o--o| ACCESS_GRANTS : "break-glass"
  REVIEW_CAMPAIGNS ||--o{ REVIEW_ITEMS : contains
  ACCESS_GRANTS ||--o{ REVIEW_ITEMS : reviewed
  RISK_FINDINGS ||--o{ RISK_FINDING_GRANTS : implicates
  ACCESS_GRANTS ||--o{ RISK_FINDING_GRANTS : "implicated in"
  RISK_FINDINGS ||--o{ RISK_REMEDIATIONS : remediated
  DATABASES ||--o{ DB_CONNECTIONS : "connected via"
  DB_CONNECTIONS ||--o{ CONNECTOR_OPERATIONS : runs
  ACCESS_GRANTS ||--o{ CONNECTOR_OPERATIONS : "applied by"
  ORGANIZATIONS ||--o{ CONNECTOR_DESTINATIONS : approves
  ORGANIZATIONS ||--o{ AUDIT_EVENTS : records
```

## 8. Database schema explanation

| Group | Tables | Notes |
|---|---|---|
| Tenancy and identity | `organizations`, `user_accounts`, `org_roles`, `sessions`, `auth_tokens`, `mfa_recovery_codes`, `login_attempts` | Passwords are Argon2id hashes. Session tokens and recovery codes are stored only as hashes; the TOTP secret is encrypted. |
| Directory | `employees`, `departments`, `groups`, `group_members`, `governance_roles`, `group_roles`, `employee_roles`, `role_parents`, `department_baseline_groups` | Role nesting (`role_parents`) drives effective-access calculation |
| Inventory | `databases`, `db_schemas`, `db_tables`, `db_columns`, `database_owners` | Columns carry a data classification (for example PII or financial) |
| Access | `access_requests`, `approval_records`, `access_grants`, `grant_extensions`, `emergency_sessions`, `emergency_actions` | CHECK constraints forbid self-approval. Grants hold scope (database/schema/table), privileges and expiry. |
| Reviews and risk | `review_campaigns`, `review_items`, `risk_findings`, `risk_finding_grants`, `risk_finding_history`, `risk_finding_notes`, `risk_remediations`, `dismissed_recommendations` | Findings are reconciled on every scan: opened, auto-resolved or re-opened |
| Connectors | `db_connections`, `connector_operations`, `connector_destinations` | Connection secrets are Fernet-encrypted and never returned. Operations need planner ≠ approver. Destinations need requester ≠ decider (CHECK). |
| Evidence and activity | `audit_events`, `notifications`, `activity_daily`, `employee_activity`, `job_runs`, `system_settings` | `audit_events` is append-only (trigger) and hash-chained per organisation |

**Isolation.** 41 of the 44 tables have Row-Level Security with a `tenant_isolation` policy (`org_id = privex_org()`). The API connects as `privex_app`, a role that cannot bypass RLS, so a bug in a query cannot read another organisation's rows. The exceptions are `organizations` (the tenant table itself), `login_attempts` (written before any tenant is known) and `alembic_version`.

**Migrations.** Schema changes are Alembic migrations (current head `ca230d2edb13`). They are tested upgrade → downgrade → upgrade on real PostgreSQL in the test suite.

Full column-level reference: [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md).

## 9. Authentication and security

| Control | Implementation | Verified by |
|---|---|---|
| Password storage | Argon2id; 12+ characters (organisations can raise this); common passwords and passwords containing the e-mail name refused | `test_auth.py` |
| Sessions | Opaque random tokens, stored as SHA-256 hashes. HttpOnly, SameSite cookie (Secure in production). 30-minute idle and 12-hour absolute timeout. Sign out everywhere. | `test_auth.py`, `test_identity.py` |
| CSRF | Double-submit token plus Origin check on every unsafe request | `test_security.py` |
| Brute force | Account lockout, per-IP sign-in throttling, write rate limits, connector-probe limit per organisation | `test_security.py`, `test_p0_fixes.py` |
| MFA | TOTP (RFC 6238) with replay protection; ten single-use recovery codes; organisation-wide enforcement; admin reset | `test_identity.py` |
| RBAC | Six built-in roles plus custom roles; permissions checked server-side on every endpoint; nobody approves their own request (service checks and DB CHECK constraints) | `test_authz_rules.py`, `test_governance.py`, `test_tenancy.py` |
| Tenant isolation | PostgreSQL RLS under a non-bypass role; adversarial cross-tenant tests | `test_tenancy.py`, `test_destinations.py` |
| SQL injection | No raw SQL from users. SQLAlchemy parameters; connector identifiers validated and quoted by the driver (`psycopg.sql`) | `test_connectors.py`, `test_security.py` |
| XSS | React escaping; strict Content-Security-Policy and security headers from nginx and the API | `test_security.py` |
| Connector SSRF | Every destination needs an organisation owner's approval (engine + host/IP/CIDR + port). Loopback, cloud metadata, link-local, multicast, reserved and PRIVEX infrastructure addresses are always refused. | `test_destinations.py`, `test_p0_fixes.py` |
| DNS rebinding | DNS re-resolved on every connection; mixed public/private answers refused; the vetted IP is pinned | `test_destinations.py` |
| TLS | `verify-full` keeps checking the certificate host name while connecting to the pinned IP (proved against a TLS test database with a local CA) | `test_destinations.py` |
| Revocation | Expired, revoked and leaver grants are revoked in the real database and verified; failures raise a critical finding | `test_connectors.py` |
| Audit | Append-only (trigger), hash-chained per organisation, verifiable from the UI; every connection attempt recorded | `test_risk_audit.py`, `test_destinations.py` |
| Secrets | `.env` is git-ignored; connector secrets are Fernet-encrypted at rest; production start-up refuses placeholder secrets, demo mode, insecure cookies and the test loopback switch | `test_foundation.py` |

**Honest scope.** These controls are tested, but PRIVEX has not had an independent security review or a penetration test. Passing tests reduce risk; they do not make the application unhackable.

## 10. Installation and setup

Requirements:
- Docker Desktop;
- Node.js 20+;
- Python 3.12 with `uv`, for development and tests.

**Run the complete application (recommended for the demonstration):**

```powershell
Copy-Item .env.example .env        # then replace every change-me value (see docs/DEVELOPMENT.md)
docker compose --profile connectors up -d --build
```

Open **http://127.0.0.1:8080**. The API container applies database migrations automatically on start.

For a first install with demo data, load the fictional organisation once into the empty database from the host. It needs `PRIVEX_DEMO_MODE=true` in `.env`; the database is published on 127.0.0.1:5432.

```powershell
cd backend
uv sync
uv run privex seed-demo
```

This writes random demo passwords to `backend/.demo-credentials`, a git-ignored file that is never printed. `seed-demo` refuses to run on a database that already holds data.

**Already installed (this machine):** the database is migrated and seeded, so starting the containers is enough:

```powershell
docker compose --profile connectors up -d
```

**Development (hot reload):** see [README.md](../README.md#quick-start-development-with-demo-data) and [DEVELOPMENT.md](DEVELOPMENT.md).

**Backups before any migration:**

```powershell
sh deploy/backup.sh                # writes backups/privex-<timestamp>.dump and checks it with pg_restore
```

## 11. Demonstration flow

Verified end to end in the browser on 9 Dec 2026 (see [DEMO_GUIDE.md](../DEMO_GUIDE.md) for the full script):

| Step | Who | Where | Result |
|---|---|---|---|
| 1. Sign in | Employee (Amit) | Sign-in page | Employee dashboard; admin pages hidden |
| 2. Request access | Employee | Access Requests → New request | Validation blocks an empty form; REQ submitted (SELECT on `analytics-warehouse › marts.revenue_daily`, 3 days) |
| 3. Approve | Owner (Ananya) | Approvals | Context shown (current access, SoD warning); "Approve & grant" records a temporary grant |
| 4. Grant and revoke | Owner | Active Grants → Temporary access | Grant listed with countdown; Revoke asks for confirmation; audit shows SUBMITTED → APPROVED → GRANTED → REVOKED |
| 5. Security monitoring | Owner | Risk Monitoring | Open findings with severity, explanation and remediation |
| 6. Audit | Owner | Audit Logs | Events filterable and exportable; hash chain verifies |
| 7. Role-based permissions | Employee vs owner | Sidebar and Ctrl K | Employees see neither the administration pages nor the admin actions; opening their URLs directly shows "not available to your role" |
| 8. MFA | Any user | Settings → Sign-in security | Enrol with an authenticator app, confirm a code, receive recovery codes (verified by automated tests; enabling it on a shared demo account would lock out other presenters) |
| 9. Connector destinations | Owner | Connector Destinations | After the upgrade, the existing sample connection waits for owner approval ("PRIVEX (upgrade)" request). Until an owner approves, a connection test is refused (`destination_pending`) and audited. Approving it is a deliberate live-demo step (DEMO_GUIDE.md, scenario 10b). |

## 12. Screenshots

Captured with headless Chrome (1440×900 desktop, 390×844 mobile) after the warm-minimalism redesign (11 Dec 2026). The previous design's screenshots are kept in [redesign/before](redesign/before). They live in [docs/screenshots](screenshots).

| | |
|---|---|
| ![Sign in](screenshots/01-sign-in.png) Sign in | ![Dashboard](screenshots/02-dashboard.png) Dashboard |
| ![Command palette](screenshots/03-command-palette.png) Ctrl K command palette | ![Approvals](screenshots/04-approvals.png) Approvals |
| ![Active grants](screenshots/05-active-grants.png) Active Grants | ![Temporary access](screenshots/06-temporary-access.png) Temporary access |
| ![Database connections](screenshots/07-database-connections.png) Database Connections | ![Inventory](screenshots/08-database-inventory.png) Database Inventory |
| ![Schemas and tables](screenshots/09-schemas-and-tables.png) Schemas & Tables | ![Risk](screenshots/10-risk-monitoring.png) Risk Monitoring |
| ![Audit](screenshots/11-audit-logs.png) Audit Logs | ![Reports](screenshots/12-reports.png) Reports |
| ![Policies](screenshots/13-policies.png) Policies | ![Destinations](screenshots/14-connector-destinations.png) Connector Destinations |
| ![Users and roles](screenshots/15-users-and-roles.png) Users & Roles | ![Settings](screenshots/16-settings-mfa.png) Settings and MFA |
| ![Mobile dashboard](screenshots/17-mobile-dashboard.png) Mobile dashboard | ![Mobile navigation](screenshots/18-mobile-navigation.png) Mobile navigation |
| ![Employee view](screenshots/19-employee-dashboard.png) Employee view (restricted navigation) | ![Hybrid theme](screenshots/20-theme-hybrid.png) Hybrid theme (graphite sidebar) |
| ![Dark theme](screenshots/21-theme-dark.png) Dark theme | |

## 13. Testing results

Results from 9 Dec 2026, on Windows 11 with PostgreSQL 16 in Docker:

| Check | Result |
|---|---|
| Backend suite, `uv run pytest` (unit, integration, database, auth, RBAC, tenant isolation, security, connectors including TLS, destination approval, migrations) | **165 passed, 0 failed, 0 skipped** (11 min 55 s, real PostgreSQL 16) |
| Backend lint, `ruff check` and `ruff format --check` (app, tests, scripts) | All checks passed |
| Frontend type check, `npm run typecheck` (TypeScript strict) | 0 errors |
| Frontend lint, `npm run lint` (ESLint) | 0 problems |
| Frontend logic suite, `npm run verify` | **100 passed, 0 failed** |
| Production build, `npm run build` | Succeeds |
| Browser integration against the Docker deployment (headless Chrome, read-only), owner and employee | **42 of 42 page loads clean.** 21 routes × 2 roles; no failed API calls, console errors, error boundaries or load failures. All tabs and dialogs (opened, then closed with Escape) work; the Ctrl K palette opens and closes; the employee sidebar hides the 3 admin pages, whose URLs show "not available to your role". |
| Live demo workflow (browser) | Employee request (validation, submit) → owner approval → temporary grant → revocation, all audited (SUBMITTED → APPROVED → GRANTED → REVOKED) |
| Connector destination check (live API, no approval given) | The pending destination is refused (`destination_pending`), and each attempt is recorded as `DB_CONNECTION_ATTEMPT refused` |
| Audit integrity after the demo workflow | Hash chain verifies: **340 events, intact** |
| Responsive layout | No horizontal page overflow on any page at 768 px and 375 px. The mobile navigation drawer opens and closes (button, Escape, overlay, navigation) and is inert while closed. |
| Accessibility sweep | 0 unnamed buttons and 0 unlabelled form fields across all pages |

One earlier full run had 1 failure (`test_submit_request_rules`). The sign-in inside it hit the 60-second database timeout while a Docker image build and a headless-browser capture were loading the same machine. The module passed on its own (16/16), and the clean full re-run above passed completely. No test was changed.

What the backend suite covers: authentication, sessions, CSRF, MFA, RBAC, tenant isolation (adversarial), governance workflows, background jobs, risk engine, reports, audit chain, migrations (upgrade/downgrade/upgrade), the database role, and connectors against a real PostgreSQL target (including TLS). Details: [TESTING.md](TESTING.md).

## 14. Limitations

- **One connector engine.** Only PostgreSQL connectors are implemented. MySQL, SQL Server, Oracle and MongoDB are designed ([ADAPTER_DESIGNS.md](ADAPTER_DESIGNS.md)) and appear in the inventory, but the API refuses to connect to them.
- **Demo data.** The demo organisation and its usage statistics are fictional; the UI labels them ("Synthetic session data").
- **No email.** Activation and reset links are issued in the UI or printed to the development console.
- **No SSO or passkeys.**
- **Not production-proven.** No independent security review, penetration test or load test.
- **Single-node limits.** Rate limits are per API process; there is a single PostgreSQL instance.
- **No billing.** Plans set usage limits only.

**Open items at submission (9 Dec 2026):**
- **Connector destination pending.** The sample connection's destination (`target-pg:5432`) awaits an owner's approval, plus a private-IP approval requested by a second person (DEMO_GUIDE.md, scenario 10b). Until then, the real-database steps (plan → approve → execute → verify) are covered by the automated suite against the sample target, not by the live deployment.
- **Deployed end-to-end script not re-run.** `backend/scripts/e2e_deployed.py` was updated for strict destination approval but deliberately not run: each run creates a new "E2E Analyst" person and account in the demo organisation.
- **Leftover test records.** Earlier E2E runs left a few "E2E Analyst …" people in the demo organisation. They are harmless, and were not deleted, to preserve existing data.
- **MFA in the browser.** MFA enrolment and enforcement are covered by automated tests; they were not enabled on a shared demo account in the browser.

## 15. Future scope

- Connectors for MySQL, SQL Server, Oracle and MongoDB, following the existing designs.
- SSO (OIDC/SAML) and passkeys (WebAuthn).
- An email provider for invitations, resets and expiry warnings.
- Scheduled reports, plus audit-chain anchoring to external storage.
- Usage-based recommendations from real database activity logs instead of demo statistics.
