# Complete feature inventory

Audit date: 9 Dec 2026. Baseline: commit `fc4f4b7` plus the **uncommitted** Phase 13 working tree (see PROJECT_OVERVIEW.md).

Status meanings:
- **REAL**: implemented end to end and verified by automated tests or recorded browser/E2E checks (dates given).
- **PARTIAL**: works, but part of the capability is missing.
- **SIMULATED**: demo data or behaviour.
- **BROKEN**: exists but behaves incorrectly.
- **PLANNED**: documented but not implemented.
- **UNVERIFIED**: code exists but there is not enough evidence; this includes everything only in the uncommitted tree.

REAL statuses rely on the test runs and checks recorded in docs/TESTING.md (1 Dec 2026). The backend suite was **not re-run** during this audit: it creates disposable databases, which needs your approval. Frontend checks were re-run (100/100).

## Counts

| Status | Features |
|---|---|
| REAL | 62 |
| PARTIAL | 10 |
| SIMULATED | 3 |
| BROKEN | 2 |
| PLANNED | 19 |
| UNVERIFIED | 9 |
| **Total** | **105** |


## A Dashboard

| Feature | Status | Evidence | Files |
|---|---|---|---|
| Overview statistics (people, grants, requests, expiring, risk) | **REAL** | Computed in the browser from the server snapshot `GET /api/state`; no hard-coded numbers | src/pages/Dashboard/Dashboard.tsx, src/hooks/useMetrics.ts |
| Organisation name in the dashboard header | **BROKEN** | Hard-coded `ORGANISATION_NAME = 'Veridian Finserv'` from mock data is shown to every workspace | src/pages/Dashboard/Dashboard.tsx:79, src/data/mock/organisation.ts:4 |
| Usage/activity charts | **SIMULATED** | Driven by `activity_daily` / `employee_activity`, which only the demo seed fills (`source='demo'`); no collection pipeline exists, so real workspaces show empty charts | backend/app/services/seed.py, src/pages/Dashboard/Dashboard.tsx |
| Security incidents panel | **PLANNED** | No incident entity exists; only risk findings | — |
| Dashboard date / organisation / department filters | **PLANNED** | Not present in the dashboard | src/pages/Dashboard/Dashboard.tsx |

## B Organisations

| Feature | Status | Evidence | Files |
|---|---|---|---|
| Self-service workspace registration | **REAL** | `POST /api/orgs/register`; test_tenancy.py; browser check 1 Dec | backend/app/api/routes/org.py, src/pages/Login.tsx (RegisterPage) |
| Operator CLI: create organisation | **REAL** | `privex create-org`; test_cli_create_org_with_activation_link | backend/app/cli.py |
| Member invitations with one-time activation link | **REAL** | `POST /api/org/invitations`; test_tenancy/test_identity; live check 1 Dec. No e-mail delivery: link handed over manually | backend/app/services/tenancy.py, src/pages/Settings/AccountsAdmin.tsx |
| Account activation | **REAL** | `POST /api/auth/activate`; test_auth.py | backend/app/services/auth.py, src/pages/Login.tsx |
| Department creation | **PARTIAL** | API `POST /api/org/departments` exists and is tested; there is no UI to create, rename or delete departments | backend/app/services/inventory.py |
| Built-in roles (owner, admin, DB admin, security officer, auditor, employee) | **REAL** | app/core/rbac.py; test_tenancy/test_identity | backend/app/core/rbac.py |
| Custom roles (permission sets) | **REAL** | `/api/org/roles`; DB CHECK forbids org.manage; test_custom_roles_grant_only_listed_permissions | backend/app/services/tenancy.py, src/pages/Settings/Organization.tsx |
| Member disable / removal / session revocation | **REAL** | `DELETE /api/org/members/{id}`, `/api/admin/accounts/*`; tests | backend/app/api/routes/auth.py, org.py |
| Organisation suspension / reactivation | **REAL** | Operator CLI only (`privex org suspend|reactivate`); test_suspension_blocks_sign_in_and_existing_sessions | backend/app/services/tenancy.py |
| Owner-requested deletion, 30-day retention, operator purge | **REAL** | test_deletion_request_retention_and_purge | backend/app/services/purge.py |
| Organisation policy settings (tighten-only) | **REAL** | `PATCH /api/org`; validation tests | backend/app/services/tenancy.py (OrgSettings) |
| Plan usage limits (users, connections) | **REAL** | Enforced server-side; test_plan_user_limit_is_enforced | backend/app/services/auth.py, connectors.py |
| Operator / platform web console | **PLANNED** | Platform administration is CLI-only | — |

## C Inventory & connectors

| Feature | Status | Evidence | Files |
|---|---|---|---|
| Database registration | **PARTIAL** | API `POST /api/org/databases` exists and is tested; no UI | backend/app/services/inventory.py |
| Inventory browsing (schemas, tables, classified columns) | **REAL** | Server snapshot; Databases page | src/pages/Databases/Databases.tsx |
| Populating schemas/tables/columns for new (non-demo) databases | **PLANNED** | No API or UI adds schemas/tables, and discovery results are not saved to the inventory. Because requests validate schema/table against the inventory, new workspaces can only request database-wide access | backend/app/services/authz.py (validate_scope) |
| PostgreSQL connector: test, discover, plan, approve, execute, verify, revoke, drift | **REAL** | test_connectors.py (13) against a real PostgreSQL 16; deployed E2E 64/64 (1 Dec 2026) | backend/app/adapters/postgres.py, backend/app/services/connectors.py |
| Connector secrets encrypted at rest (Fernet), write-only | **REAL** | test_connection_secret_never_exposed | backend/app/core/crypto.py |
| Privilege and role discovery (PostgreSQL) | **REAL** | test_test_and_discover_read_only | backend/app/adapters/postgres.py |
| Connection health monitoring job and fields | **UNVERIFIED** | Uncommitted Phase 13 code; framework tests passed in one run (1 Dec) but are not committed | backend/app/services/connectors.py (check_health) |
| Encryption key rotation CLI (`privex rotate-keys`) | **UNVERIFIED** | Uncommitted; test_rotate_keys passed once (1 Dec) | backend/app/cli.py |
| Step compensation and `partially_applied` status | **UNVERIFIED** | Uncommitted; unit tests passed; migration 82c565016d41 not applied to the deployment | backend/app/adapters/base.py, alembic/versions/20261201_82c565016d41_* |
| MySQL connector | **UNVERIFIED** | Uncommitted. Adapter registered in the working tree. Last full module run: 8 passed / 5 failed (test-side bugs since fixed); the rerun after fixes did not complete | backend/app/adapters/mysql.py, tests/test_connector_mysql.py |
| SQL Server connector | **UNVERIFIED** | Uncommitted; adapter and 8 tests written, never executed; adapter not registered | backend/app/adapters/mssql.py |
| Oracle connector | **UNVERIFIED** | Uncommitted; adapter written, no tests, not registered; container image not downloaded | backend/app/adapters/oracle.py |
| MongoDB connector (with owner opt-in) | **UNVERIFIED** | Uncommitted; adapter written, no tests, not registered | backend/app/adapters/mongodb.py |
| Connector management UI (PostgreSQL) | **REAL** | Connectors page; browser verification 1 Dec | src/pages/Connectors/Connectors.tsx |
| Engine-specific connection forms and health display | **UNVERIFIED** | Uncommitted UI changes; typecheck and lint pass; not exercised in a browser | src/pages/Connectors/Connectors.tsx |

## D Access governance

| Feature | Status | Evidence | Files |
|---|---|---|---|
| Access requests with justification and policy checks | **REAL** | test_governance.py; E2E | backend/app/services/governance.py, src/pages/Requests |
| Request lifecycle (cancel, SLA expiry) | **REAL** | test_governance/test_emergency_jobs | backend/app/services/lifecycle.py |
| Owner/admin approval, self-approval blocked (service + DB CHECK) | **REAL** | test_governance; test_identity | backend/app/services/authz.py |
| Dual approval by organisation policy | **REAL** | test_dual_approval_for_production; live check 1 Dec | backend/app/services/governance.py |
| Multi-level approval chains (more than 2 approvers, named levels) | **PLANNED** | Model allows approvals_required > 2; policy offers 1 or 2 only | — |
| Rejection with mandatory comment | **REAL** | test_governance | backend/app/services/governance.py |
| Grant recording, revoke, modify | **REAL** | test_governance; E2E | backend/app/services/governance.py |
| Extension requests and decisions | **REAL** | test_governance | backend/app/services/governance.py |
| Effective permissions and inheritance graph | **REAL** | Server engine with parity tests against the TS engine; Access Explorer | backend/app/services/permissions.py, src/services/permissions.ts |
| Permission explanations | **REAL** | Explainer over server data; frontend verify checks | src/services/explainer.ts |
| What-if simulation (access diff) | **REAL** | Client-side computation over server data; nothing persisted (by design) | src/components/common/AccessDiffView.tsx |
| Least-privilege recommendations | **REAL** | List generated client-side, apply/dismiss through the API (`/api/recommendations/*`). The server list endpoint `GET /api/recommendations` is unused by the UI (duplicate logic) | src/services/recommendations.ts, backend/app/services/recommendations.py |
| PRIVEX Assistant | **REAL** | Deterministic keyword answers over loaded data; not an AI model (labelled so) | src/services/assistant.ts |

## E Temporary & privileged access

| Feature | Status | Evidence | Files |
|---|---|---|---|
| Temporary grants with automatic expiry (PRIVEX records) | **REAL** | test_emergency_jobs; E2E | backend/app/services/lifecycle.py |
| Automatic database revocation on expiry (PostgreSQL) | **REAL** | test_connectors expiry tests against a real PostgreSQL; deployed E2E 64/64 (1 Dec 2026) | backend/app/services/connectors.py (revoke_expired_grants) |
| Critical finding when expiry revocation fails | **REAL** | test_failed_expiry_revocation_raises_a_critical_incident | backend/app/services/risk.py |
| Database revocation when access is revoked in PRIVEX or by the Leaver workflow | **PARTIAL** | The automatic job handles status `expired` only. Grants revoked manually or by offboarding stay in the database until someone plans and executes a revoke operation | backend/app/services/connectors.py:640 |
| Just-in-time elevation workflow | **PARTIAL** | Time-bound requests and break-glass exist; no self-service checkout/elevation flow | backend/app/services/governance.py, emergency.py |
| Privileged account inventory | **PARTIAL** | Discovery flags superusers or administrative accounts per connection; no inventory module | backend/app/adapters/* |
| Break-glass emergency access with mandatory review | **REAL** | test_emergency_jobs | backend/app/services/emergency.py, src/pages/EmergencyAccess |
| Privileged session tracking / activity recording | **PLANNED** | Not implemented | — |
| Demo clock (simulated time) | **SIMULATED** | Demo mode only, labelled; refused in production | backend/app/services/clock.py |

## F Identity

| Feature | Status | Evidence | Files |
|---|---|---|---|
| Password sign-in, Argon2id, HttpOnly session cookie, CSRF | **REAL** | test_auth.py, test_security.py | backend/app/services/auth.py, app/api/deps.py |
| Password reset | **PARTIAL** | Token flow works and is tested, but no e-mail provider exists: in development the link is printed to the API log; in production nothing is delivered | backend/app/services/mailer.py |
| Organisation password length policy | **REAL** | test_organisation_password_length | backend/app/services/auth.py |
| Account lockout and IP throttling (including MFA failures) | **REAL** | test_auth; test_guessing_codes_across_new_sessions_locks_the_account | backend/app/services/auth.py, mfa.py |
| TOTP MFA enrolment and sign-in | **REAL** | test_identity.py; browser check 1 Dec | backend/app/services/mfa.py, src/components/auth/MfaEnrolment.tsx |
| Recovery codes (hashed, single use) | **REAL** | test_recovery_codes_are_single_use | backend/app/services/mfa.py |
| Organisation-enforced MFA and admin reset | **REAL** | test_organisation_can_require_mfa; live check | backend/app/api/deps.py |
| Session and device list, remote termination | **REAL** | test_sessions_list_end_and_login_history; live check | backend/app/api/routes/auth.py, src/pages/Settings/Security.tsx |
| Sign-in history | **REAL** | Same tests | backend/app/api/routes/auth.py |
| IP allowlist per organisation | **REAL** | test_ip_allowlist | backend/app/services/tenancy.py |
| SSO (OIDC / SAML) | **PLANNED** | Not implemented | docs/IDENTITY.md |
| WebAuthn / passkeys | **PLANNED** | Not implemented | docs/IDENTITY.md |
| Risk-based authentication | **PLANNED** | Not implemented | — |

## G Policy

| Feature | Status | Evidence | Files |
|---|---|---|---|
| Organisation policy settings (tighten-only) | **REAL** | test_settings_tighten_policy_and_are_validated | backend/app/services/org_policy.py |
| RBAC permissions (built-in + custom) | **REAL** | Tests | backend/app/core/rbac.py |
| Production / privileged approval requirements | **REAL** | dual_approval rule; tests | backend/app/services/governance.py |
| Policy engine: ABAC rules, versioning, simulation, conflicts, explanations | **PLANNED** | No policy documents or evaluator; rules are code plus organisation settings | — |
| Time-of-day / network restrictions per database | **PLANNED** | Only an organisation-wide IP allowlist exists | — |

## H Risk

| Feature | Status | Evidence | Files |
|---|---|---|---|
| Rule-based risk detection (12 rules plus revocation_failed) | **REAL** | test_risk_audit.py (parity with the TS engine) | backend/app/services/risk.py |
| Detectors that rely on usage telemetry (dormant, unused, off-hours, bulk reads) | **SIMULATED** | Rules are real, but their input (`employee_activity`, `activity_daily`) is demo seed data; nothing collects activity from databases | backend/app/services/risk.py, seed.py |
| Risk score | **REAL** | `risk_score()`; returned by `GET /api/risks/meta` | backend/app/services/risk.py |
| Remediation with impact preview | **REAL** | test_risk_audit | backend/app/services/remediation.py |
| Finding lifecycle, notes, history | **REAL** | test_risk_audit | backend/app/services/remediation.py |
| Security incidents (assignment, investigation, resolution) | **PLANNED** | Not implemented | — |
| Configurable detection thresholds | **PLANNED** | Thresholds are constants | backend/app/services/risk.py (DETECTION_THRESHOLDS) |

## I Audit & compliance

| Feature | Status | Evidence | Files |
|---|---|---|---|
| Per-organisation hash-chained append-only audit | **REAL** | test_risk_audit, test_tenancy, test_db_role | backend/app/services/audit.py |
| Audit chain verification (API, UI, CLI) | **REAL** | Tests; E2E | backend/app/services/audit.py |
| Audit trail UI with filters | **PARTIAL** | Shows only the latest 2,000 events from the snapshot (`AUDIT_LIMIT`); the paged and filtered `GET /api/audit` exists but the UI does not use it | src/pages/AuditTrail/AuditTrail.tsx, backend/app/services/snapshot.py:44 |
| Audit CSV export | **REAL** | Client-side export of loaded events (same 2,000 limit) | src/pages/AuditTrail/AuditTrail.tsx |
| Access review campaigns | **REAL** | test_governance | backend/app/services/reviews.py |
| Audit retention enforcement | **PARTIAL** | `audit_retention_days` is stored per plan but never enforced; audit rows are never archived or pruned | backend/app/models/tenancy.py |
| Compliance mappings, evidence packages, compliance reports | **PLANNED** | Not implemented | docs/EXECUTION_CHECKLIST.md |
| Backup and restore | **REAL** | deploy/backup.sh; restore tested 1 Dec | deploy/backup.sh, docs/BACKUP_RECOVERY.md |

## J Reporting

| Feature | Status | Evidence | Files |
|---|---|---|---|
| Eight governance reports with CSV export | **REAL** | Built client-side from the snapshot; frontend verify checks | src/services/reports.ts, src/pages/Reports |
| PDF export | **PARTIAL** | Browser print only | src/pages/Reports/Reports.tsx:53 |
| Historical analytics and trends | **PLANNED** | Not implemented | — |

## K Notifications

| Feature | Status | Evidence | Files |
|---|---|---|---|
| In-app notifications (per user and administrator broadcast) | **REAL** | test_governance | backend/app/services/common.py |
| E-mail notifications | **PLANNED** | Console mailer only | backend/app/services/mailer.py |
| Webhooks, Slack, Microsoft Teams | **PLANNED** | Not implemented | — |
| Delivery status, retries, dead-letter | **PLANNED** | Not implemented | — |

## L Billing

| Feature | Status | Evidence | Files |
|---|---|---|---|
| Plans as usage limits | **PARTIAL** | Plans set limits only; assigned by the operator | backend/app/services/tenancy.py (PLAN_LIMITS) |
| Payments, invoices, trials, subscription lifecycle | **PLANNED** | Not implemented | — |

## M Administration

| Feature | Status | Evidence | Files |
|---|---|---|---|
| Settings: appearance, account, password change | **REAL** | Browser checks; test_auth | src/pages/Settings/Settings.tsx |
| Help page | **REAL** | Static guidance; states PostgreSQL is the only connector, which is accurate for the committed baseline | src/pages/Help/Help.tsx |
| Profile page | **REAL** | Own requests and access from the snapshot | src/pages/Profile/Profile.tsx |
| Global search | **REAL** | Client-side search over the loaded snapshot | src/services/search.ts |
| Health and readiness endpoints | **REAL** | test_foundation | backend/app/api/routes/health.py |
| Background jobs (8 in working tree, 7 committed) with advisory lock, per tenant | **REAL** | test_emergency_jobs, test_tenancy | backend/app/jobs/ |
| Job history view `GET /api/system/jobs` | **BROKEN** | Returns `job_runs`, a platform table without tenant scoping. Any organisation's administrator sees all tenants' job runs, including error text naming other organisation IDs | backend/app/api/routes/emergency.py:114 |
| Docker Compose deployment (db, api, web, sample targets) | **UNVERIFIED** | Verified 1 Dec (E2E 64/64). On 9 Dec the Docker engine was not running, so the deployment was not reachable and could not be re-verified | docker-compose.yml |
