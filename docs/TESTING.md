# Testing

PRIVEX has two automated suites, plus manual browser QA recorded in [DEMO_GUIDE.md](../DEMO_GUIDE.md#verification-log).

> Tests show that the behaviours they check work as intended. They do not prove the absence of vulnerabilities, and **passing them does not make PRIVEX production-secure.** No independent penetration test has been performed.

## Running the tests

**Backend** needs the PostgreSQL container (`docker compose up -d db`). Each test gets a fresh database cloned from a migrated template. Nothing touches your development data.
```sh
cd backend
uv run pytest                       # whole suite
uv run pytest tests/test_security.py -q
uv run ruff check app tests scripts && uv run ruff format --check app tests scripts
```
End-to-end check of a **running deployment** (demo data loaded, sample target database running with its connector password set). It walks the whole workflow through the public API, sending `Origin` and CSRF headers like a browser, and checks privileges directly in PostgreSQL:
```sh
uv run python scripts/e2e_deployed.py --base http://127.0.0.1:8080
```
Connector integration tests run against the sample target database. Start it with `docker compose --profile connectors up -d target-pg` and set the connector password ([DATABASE_ADAPTERS.md](DATABASE_ADAPTERS.md#trying-it-locally)). Without it, those tests are **skipped with a reason**; they never pass silently.

**Frontend:**
```sh
npm run typecheck      # strict TypeScript
npm run lint           # ESLint (TypeScript + React hooks rules)
npm run verify         # headless business-logic checks
npm run build          # production bundle
```

## Backend suite (pytest, real PostgreSQL 16)

Since Phase 11 the application under test connects as a **non-owner, `NOBYPASSRLS` runtime role**, like production. Row-Level Security is therefore enforced in every test, not only in the tenancy tests. Tests that must inspect or tamper with the database directly use the owner connection (`fresh_db_url`). Each test's `db` session is bound to a fresh organisation.

| Module | Tests | Covers |
|---|---|---|
| `test_foundation.py` | 10 | Health endpoints, migrations upgrade → downgrade → upgrade, models match migrations, security headers, JSON errors, production config validation (including the required separate runtime database role), CLI |
| `test_auth.py` | 20 | Sign-in, cookies, CSRF, lockout, IP throttling, rate limits, identical errors for wrong password vs unknown email, idle and absolute timeouts, logout / logout-all, password change / reset (single use, expiry, no enumeration), activation, admin account rules (no self-demotion, last admin protected) |
| `test_authz_rules.py` | 5 | Decision rights, revoke rights, privilege and scope validation |
| `test_governance.py` | 16 | Scoped snapshot per role, request rules and mass assignment, owner approvals, no self-approval (service and database constraint), concurrent approvals (one wins, one gets 409), extensions, revoke and modify, reviews, Joiner/Mover/Leaver, private notifications, demo clock expiry, effective-permission parity with the frontend engine |
| `test_risk_audit.py` | 11 | Risk-rule parity with the TypeScript engine, the new rules, reconciliation idempotency, remediation, recommendations, audit scoping and paging, append-only enforcement, tamper detection by a privileged database user |
| `test_emergency_jobs.py` | 12 | Break-glass immediate vs approval path, the 8-hour cap at the database constraint, automatic expiry via jobs, job idempotency and advisory lock, failure isolation, housekeeping never deletes audit rows |
| `test_connectors.py` | 13 | Read-only test and discovery, re-pointing a connection resets it to untested and read-only (admin only, audited), secret never exposed, wrong password reported without the secret, refusal of dangerous targets and injection, typed confirmation for high-risk plans, full plan → approve → execute → verify → revoke lifecycle against a real PostgreSQL target, endpoint restrictions, unsupported engines |
| `test_adapter_designs.py` | 2 | The capability matrix cannot advertise a design-only engine as implemented; design links and privilege mappings are complete |
| `test_security.py` | 7 | Body-size limit (declared and streamed), 500s reveal nothing and keep headers, database outage → 503 without driver details, session replay after logout, cross-user object access (IDOR), CSRF with a valid session, production hides docs and sends HSTS |
| `test_db_role.py` | 2 | The runtime database role cannot UPDATE, DELETE, TRUNCATE or disable triggers on `audit_events`, cannot create tables or roles; the application (login, joiner, audit verification) works entirely under that role |
| `test_seed.py` | 5 | Demo seed counts and accounts, refusal on non-empty databases, current timestamps |
| `test_tenancy.py` | 16 | Adversarial multi-tenant isolation:<br>• snapshots and audit trails contain nothing of the other workspace;<br>• 12 cross-tenant writes and reads with manipulated ids fail with nothing changed;<br>• swapped session cookies;<br>• RLS as the runtime role (no context → no rows and no inserts; cross-tenant insert or move refused; lookup functions reveal only ids);<br>• the tenant context never outlives a transaction;<br>• platform-wide e-mail uniqueness without disclosure;<br>• invitations, role limits and owner protection; custom roles;<br>• plan limits; policy tightening and validation;<br>• suspension; deletion, retention and purge;<br>• per-tenant jobs;<br>• registration switch; operator CLI |
| `test_identity.py` | 10 | TOTP enrolment and sign-in, secret encrypted and never returned, replay refused, recovery codes single-use and hashed, wrong codes end the pending sign-in, MFA failures across new sessions lock the account, enabling MFA ends other sessions, disabling needs password + code, organisation-required MFA (enrolment state, owner must enrol first, admin reset), IP allowlist (lockout guard, sign-in and existing sessions), organisation password length, session list / remote end / foreign session 404, login history, dual approval on production (self-approval refused, same approver twice refused, rejection at any step) |
| **Total** | **129** | |

## Frontend suite (`npm run verify`, 100 checks)
Drives the original client-side engines with the same pipeline as the prototype store:
- seed integrity, inheritance paths, explainer output, cycle safety;
- request and approval flows, expiry and extensions;
- risk remediation, recommendations, Joiner/Mover/Leaver, emergency access, reviews;
- assistant intents, the eight reports, CSV escaping;
- the same-origin path guard used for notification links;
- role and permission hints from the server session (an auditor is not an administrator; permissions belong only to the signed-in identity).

The server ports of these engines are checked against them for parity in the backend suite.

## Latest results

| Check | Result |
|---|---|
| `uv run pytest`, final college completion (9 Dec 2026: strict connector destination approval, P0 fixes, UI redesign) | **165 passed, 0 failed, 0 skipped (11 min 55 s).** An earlier run under heavy concurrent machine load had 1 timeout-induced failure (`test_submit_request_rules`, 60 s DB timeout during sign-in); it passed alone (16/16) and in the clean re-run. |
| Frontend, final | `npm run typecheck` 0 errors · `npm run lint` 0 problems · `npm run verify` 100 passed · `npm run build` OK |
| Browser integration (headless Chrome against the Docker deployment, read-only), final | 42/42 page loads clean (21 routes × owner and employee): no failed API calls, console errors, error boundaries or load failures; all tabs and dialogs work; palette opens and closes; role-based navigation correct |
| `uv run pytest`, Phase 12 (identity, dual approval, expiry → database revocation) | **129 passed, 0 failed, 0 skipped (21 min 33 s); 14 new tests (10 identity, 4 expiry revocation against real PostgreSQL)** |
| `uv run pytest`, Phase 11 (multi-tenancy, app as non-owner RLS role) | 115 passed, 0 failed (11 min 12 s) |
| `uv run pytest` (pytest 9.2.0, Phase 10) | 99 passed, 0 failed (11 min 0 s) |
| `uv run pytest` (pytest 8.4.2, before the upgrade) | 99 passed, 0 failed (9 min 59 s) |
| `ruff check` / `ruff format --check` (app, tests, scripts) | All checks passed (Phase 12) |
| `npm run typecheck` | Pass (0 errors) |
| `npm run lint` | Pass (0 errors, 0 warnings) |
| `npm run verify` | 100 passed, 0 failed (Phase 12) |
| `npm run build` | Pass, inside the `web` image build |
| Browser QA (full stack) | See [DEMO_GUIDE.md](../DEMO_GUIDE.md#full-stack-qa-30-nov--1-dec-2026) |
| Backup → restore → `verify-audit` | Pass ([BACKUP_RECOVERY.md](BACKUP_RECOVERY.md)) |
| Container deployment (`docker compose --profile connectors up -d --build`) | Pass: db and api healthy, web serving. Migrations at head; API running as `privex_app` (log: least-privileged) |
| Deployed HTTP surface via nginx :8080 | Pass: health, SPA deep links, `/api` routing; security headers on pages, assets, 404s, API errors and nginx 413s; 413 for oversized bodies (nginx and API); no CORS for foreign origins; foreign `Origin` and bad CSRF → 403; forged `X-Forwarded-For` ignored |
| Database outage (db container stopped) | Pass: `503 database_unavailable` with `Retry-After` in about 8 s; SPA still served; automatic recovery |
| `scripts/e2e_deployed.py` against the deployment | **62 passed, 0 failed** (run 4 times in Phase 10; once more after the multi-tenancy upgrade of the live database) |
| Live upgrade to multi-tenancy (1 Dec 2026) | Backup `privex-20261201T130019Z.dump` taken first. Migration `934cb8f0b33b` applied by the API container. Existing data became organisation `veridian-demo`, with one owner. `privex_app` has `rolbypassrls = false`; 39 `tenant_isolation` policies. `privex verify-audit`: 205 pre-upgrade (version 1) and new (version 2) events verify in one chain. |
| Phase 12 deployment (1 Dec 2026) | Backup `privex-20261201T142041Z.dump` taken first. Migration `7663f3becad6` applied, runtime role least-privileged (44 tables). All three workspaces' audit chains verify. |
| `scripts/e2e_deployed.py` after Phase 12 | **64 passed, 0 failed**. Includes: expiry revokes the privilege in PostgreSQL automatically (checked directly), the operation is recorded as approved by `policy:expiry`, `DB_AUTO_REVOKED` is audited, and the manual revoke path still works. |
| Live Phase 12 checks via nginx (`northwind-analytics` test workspace) | **20 passed, 0 failed**: second factor required at sign-in; organisation-required MFA puts a new member in enrolment state (403 until enrolled); sessions listed with address and device, one ended remotely and then refused; login history; a production request needs two approvers (requester refused, same approver twice refused, second approver grants); audit events present; chain verifies |
| Phase 12 UI in the browser | Settings → Sign-in security: MFA turned on (setup key, code, 10 recovery codes shown once). Sign-out → password → two-factor screen → code → signed in. Session list shows "Chrome on Windows", address and history. Organisation policy (require MFA, dual approval for production) saved from the UI and confirmed via the API. |
| Revocation failure → critical incident | Tested against the real target PostgreSQL by fault injection (`test_connectors.py`): failed revoke operation, critical notifications, Critical `revocation_failed` finding, retry after 15 min, finding auto-resolved once the revoke is verified; a read-only connection also raises the finding. Not reproduced on the live deployment. |
| Live isolation probe via nginx :8080 | A newly registered workspace sees no demo data. Its audit trail holds only its own events. Six cross-tenant reads and writes on demo ids (grant revoke, offboard, finding history, request on `DB01`, connector test, account disable) return 404. Its connector list is empty, and both chains verify. |
| Registration and organisation UI in the browser | `/register` creates a workspace and signs the owner in. Settings shows the organisation (plan, usage against limits, policy), custom roles, deletion and members. No new console errors. |
| Manual UI workflow on the deployment | Pass: account → activation → request → owner approval → plan → approval → execute → verified in PostgreSQL → revoke → verified absent ([DEMO_GUIDE.md](../DEMO_GUIDE.md#docker-deployment-verification-1-dec-2026)) |
| Runtime role on the live database | `privex_app`: not superuser, owns nothing; only SELECT and INSERT on `audit_events`; UPDATE, DELETE, TRUNCATE and DISABLE TRIGGER refused |

## Dependency audit
Run on 1 Dec 2026:

| Tool | Before | Action | After |
|---|---|---|---|
| `pip-audit` (runtime dependencies from `uv.lock`) | `cryptography` 46.0.7: 4 advisories | Upgraded to 50.0.2 (constraint `>=50,<51`) | No known vulnerabilities |
| `pip-audit` (dev dependencies) | `pytest` 8.4.2: PYSEC-2026-1845 | Upgraded to pytest 9.2.0 (constraint `>=9.0.3,<10`); full suite re-run | No known vulnerabilities in any of the 46 runtime and dev packages |
| `npm audit` | 6 (5 high, 1 moderate): react-router-dom, vite/esbuild, postcss | `npm audit fix` (react-router-dom 6.30.6, postcss 8.5.34), vite 5 → 6.4.6; ESLint 9 added later | 2 moderate, both from `react-router` 6.30.x (reported for `react-router` and `react-router-dom`); 0 high, 0 critical |

**Accepted:** two moderate advisories in `react-router` are fixed only in v7, a major upgrade:
- GHSA-wrjc-x8rr-h8h6, open redirect via backslash paths in `<Link>` / `useNavigate`. Reviewed every navigation in `src/`:
  - all targets except notification links are built in code from fixed paths (`/access-explorer`, `/approvals`, …), and record IDs only go into the query string;
  - notification links, which the server generates, go through `safeInternalPath`, which rejects `//`, `/\`, absolute and scheme URLs. `npm run verify` checks this.

  Residual risk: low.
- GHSA-337j-9hxr-rhxg, SSR hydration. It does not apply: PRIVEX does not use server-side rendering.

Re-run both audits before each release.

## Not covered by automated tests
- Browser end-to-end tests: flows were checked manually in the browser pane, not with Playwright or Cypress.
- Load and concurrency beyond the two-request approval race.
- Multi-replica deployment (per-process write limits, scheduler lock contention under load).
- The nginx configuration: covered by the deployment checks and `scripts/e2e_deployed.py`, not by pytest.
- Expiry → database: when a grant expires in PRIVEX, the PostgreSQL privilege remains until someone runs a revoke operation. This is by design (every database change needs approval). The E2E script checks both halves.
- MySQL, SQL Server, Oracle and MongoDB connectors (not implemented).
- Accessibility audit and cross-browser testing (Firefox, Safari).
