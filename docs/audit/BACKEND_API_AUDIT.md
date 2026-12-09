# Report 4: Backend and API audit

Scope: `backend/app` (FastAPI). The endpoint list below was produced by introspecting the route modules, with no database involved: **90 endpoints**, of which 89 are committed and 1 (`/connectors/{id}/health-check`) is uncommitted.

## Request pipeline
1. `RequestContextMiddleware`: request id; security headers; CSP `default-src 'none'`; 500 → generic JSON; database outage → 503 with `Retry-After`.
2. `BodySizeLimitMiddleware`: 1 MiB.
3. `current_ctx` (`app/api/deps.py`):
   - resolves the session cookie through a SECURITY DEFINER lookup and binds the tenant (`privex.org_id`);
   - enforces the organisation IP allowlist;
   - enforces the second-factor state, with exact-path exemptions;
   - on unsafe methods: Origin check, CSRF double submit, per-user write rate limit;
   - builds the `Principal` (role and permissions read from the database, never from the client).
4. Narrower dependencies: `members_ctx` (`members.manage`), `owner_ctx` (`org.manage`). Most authorisation happens **inside services** (`require_admin`, `require_permission`, owner checks, self-approval checks), so a route showing only `current_ctx` is not unprotected.
5. Request bodies are strict Pydantic models (`extra="forbid"`), with identifier and pattern validation.

## Endpoints
| Method | Path | Auth dependency | Handler | Tests |
|---|---|---|---|---|
| GET | `/api/admin/accounts` | `members.manage` | `auth.list_accounts` | test_auth, test_identity |
| POST | `/api/admin/accounts` | `members.manage` | `auth.create_account` | test_auth, test_identity |
| POST | `/api/admin/accounts/{account_id}/activation-link` | `members.manage` | `auth.reissue_activation` | test_auth, test_identity |
| PUT | `/api/admin/accounts/{account_id}/active` | `members.manage` | `auth.set_active` | test_auth, test_identity |
| POST | `/api/admin/accounts/{account_id}/mfa/reset` | `members.manage` | `auth.reset_mfa` | test_auth, test_identity |
| POST | `/api/admin/accounts/{account_id}/revoke-sessions` | `members.manage` | `auth.revoke_sessions` | test_auth, test_identity |
| PUT | `/api/admin/accounts/{account_id}/role` | `members.manage` | `auth.set_role` | test_auth, test_identity |
| GET | `/api/audit` | signed-in session (checks inside service) | `risk_audit.list_audit` | test_risk_audit |
| GET | `/api/audit/verify` | signed-in session (checks inside service) | `risk_audit.verify_audit` | test_risk_audit |
| POST | `/api/auth/activate` | none + rate limit | `auth.activate` | test_auth, test_identity |
| POST | `/api/auth/login` | none + rate limit | `auth.login` | test_auth, test_identity |
| GET | `/api/auth/login-history` | signed-in session (checks inside service) | `auth.login_history` | test_auth, test_identity |
| POST | `/api/auth/logout` | signed-in session (checks inside service) | `auth.logout` | test_auth, test_identity |
| POST | `/api/auth/logout-all` | signed-in session (checks inside service) | `auth.logout_all` | test_auth, test_identity |
| GET | `/api/auth/me` | signed-in session (checks inside service) | `auth.me` | test_auth, test_identity |
| GET | `/api/auth/mfa` | signed-in session (checks inside service) | `auth.mfa_status` | test_auth, test_identity |
| POST | `/api/auth/mfa/disable` | signed-in session (checks inside service) | `auth.mfa_disable` | test_auth, test_identity |
| POST | `/api/auth/mfa/enable` | signed-in session (checks inside service) | `auth.mfa_enable` | test_auth, test_identity |
| POST | `/api/auth/mfa/recovery-codes` | signed-in session (checks inside service) | `auth.mfa_recovery_codes` | test_auth, test_identity |
| POST | `/api/auth/mfa/setup` | signed-in session (checks inside service) | `auth.mfa_setup` | test_auth, test_identity |
| POST | `/api/auth/mfa/verify` | signed-in session (checks inside service) + rate limit | `auth.mfa_verify` | test_auth, test_identity |
| POST | `/api/auth/password/change` | signed-in session (checks inside service) | `auth.change_password` | test_auth, test_identity |
| POST | `/api/auth/password/forgot` | none + rate limit | `auth.forgot_password` | test_auth, test_identity |
| POST | `/api/auth/password/reset` | none + rate limit | `auth.reset_password` | test_auth, test_identity |
| GET | `/api/auth/sessions` | signed-in session (checks inside service) | `auth.my_sessions` | test_auth, test_identity |
| DELETE | `/api/auth/sessions/{session_id}` | signed-in session (checks inside service) | `auth.end_session` | test_auth, test_identity |
| GET | `/api/connector-operations` | signed-in session (checks inside service) | `connectors.list_operations` | test_connectors (+ uncommitted test_connector_*) |
| POST | `/api/connector-operations` | signed-in session (checks inside service) | `connectors.plan` | test_connectors (+ uncommitted test_connector_*) |
| POST | `/api/connector-operations/{op_id}/decision` | signed-in session (checks inside service) | `connectors.decide` | test_connectors (+ uncommitted test_connector_*) |
| POST | `/api/connector-operations/{op_id}/execute` | signed-in session (checks inside service) | `connectors.execute` | test_connectors (+ uncommitted test_connector_*) |
| POST | `/api/connector-operations/{op_id}/verify` | signed-in session (checks inside service) | `connectors.verify` | test_connectors (+ uncommitted test_connector_*) |
| GET | `/api/connectors` | signed-in session (checks inside service) | `connectors.list_connections` | test_connectors (+ uncommitted test_connector_*) |
| POST | `/api/connectors` | signed-in session (checks inside service) | `connectors.create_connection` | test_connectors (+ uncommitted test_connector_*) |
| GET | `/api/connectors/capabilities` | signed-in session (checks inside service) | `connectors.capabilities` | test_connectors (+ uncommitted test_connector_*) |
| PATCH | `/api/connectors/{connection_id}` | signed-in session (checks inside service) | `connectors.update_connection` | test_connectors (+ uncommitted test_connector_*) |
| POST | `/api/connectors/{connection_id}/discover` | signed-in session (checks inside service) | `connectors.discover` | test_connectors (+ uncommitted test_connector_*) |
| POST | `/api/connectors/{connection_id}/health-check` **(uncommitted)** | signed-in session (checks inside service) | `connectors.health_check` | test_connectors (+ uncommitted test_connector_*) |
| POST | `/api/connectors/{connection_id}/test` | signed-in session (checks inside service) | `connectors.test_connection` | test_connectors (+ uncommitted test_connector_*) |
| POST | `/api/emergency` | signed-in session (checks inside service) | `emergency.open_emergency` | test_emergency_jobs |
| GET | `/api/emergency/policy` | signed-in session (checks inside service) | `emergency.policy` | test_emergency_jobs |
| PUT | `/api/emergency/policy/groups` | signed-in session (checks inside service) | `emergency.set_groups` | test_emergency_jobs |
| POST | `/api/emergency/{emergency_id}/actions` | signed-in session (checks inside service) | `emergency.log_action` | test_emergency_jobs |
| POST | `/api/emergency/{emergency_id}/decision` | signed-in session (checks inside service) | `emergency.decide` | test_emergency_jobs |
| POST | `/api/emergency/{emergency_id}/review` | signed-in session (checks inside service) | `emergency.review` | test_emergency_jobs |
| POST | `/api/emergency/{emergency_id}/revoke` | signed-in session (checks inside service) | `emergency.revoke` | test_emergency_jobs |
| POST | `/api/extensions/{ext_id}/decision` | signed-in session (checks inside service) | `governance.decide_extension` | test_governance, test_tenancy |
| POST | `/api/grants/{grant_id}/extensions` | signed-in session (checks inside service) | `governance.request_extension` | test_governance, test_tenancy |
| POST | `/api/grants/{grant_id}/modify` | signed-in session (checks inside service) | `governance.modify_grant` | test_governance, test_tenancy |
| POST | `/api/grants/{grant_id}/revoke` | signed-in session (checks inside service) | `governance.revoke_grant` | test_governance, test_tenancy |
| GET | `/api/health/live` | none | `health.live` | test_foundation |
| GET | `/api/health/ready` | none | `health.ready` | test_foundation |
| POST | `/api/notifications/read-all` | signed-in session (checks inside service) | `governance.read_all` | test_governance, test_tenancy |
| POST | `/api/notifications/{notification_id}/read` | signed-in session (checks inside service) | `governance.read_notification` | test_governance, test_tenancy |
| GET | `/api/org` | signed-in session (checks inside service) | `org.get_org` | test_tenancy, test_identity |
| PATCH | `/api/org` | `org.manage` | `org.update_org` | test_tenancy, test_identity |
| POST | `/api/org/databases` | signed-in session (checks inside service) | `org.register_database` | test_tenancy, test_identity |
| POST | `/api/org/deletion` | `org.manage` | `org.request_deletion` | test_tenancy, test_identity |
| POST | `/api/org/departments` | signed-in session (checks inside service) | `org.create_department` | test_tenancy, test_identity |
| POST | `/api/org/invitations` | `members.manage` | `org.invite` | test_tenancy, test_identity |
| GET | `/api/org/members` | `members.manage` | `org.list_members` | test_tenancy, test_identity |
| DELETE | `/api/org/members/{account_id}` | `members.manage` | `org.remove_member` | test_tenancy, test_identity |
| GET | `/api/org/roles` | signed-in session (checks inside service) | `org.list_roles` | test_tenancy, test_identity |
| POST | `/api/org/roles` | `members.manage` | `org.create_role` | test_tenancy, test_identity |
| DELETE | `/api/org/roles/{role_id}` | `members.manage` | `org.delete_role` | test_tenancy, test_identity |
| PUT | `/api/org/roles/{role_id}` | `members.manage` | `org.update_role` | test_tenancy, test_identity |
| POST | `/api/orgs/register` | none + rate limit | `org.register` | test_tenancy, test_identity |
| GET | `/api/orgs/registration` | none | `org.registration_info` | test_tenancy, test_identity |
| POST | `/api/people` | signed-in session (checks inside service) | `governance.onboard` | test_governance, test_tenancy |
| POST | `/api/people/{employee_id}/memberships` | signed-in session (checks inside service) | `governance.membership` | test_governance, test_tenancy |
| POST | `/api/people/{employee_id}/offboard` | signed-in session (checks inside service) | `governance.offboard` | test_governance, test_tenancy |
| PUT | `/api/people/{employee_id}/status` | signed-in session (checks inside service) | `governance.set_status` | test_governance, test_tenancy |
| POST | `/api/people/{employee_id}/transfer` | signed-in session (checks inside service) | `governance.transfer` | test_governance, test_tenancy |
| GET | `/api/recommendations` | signed-in session (checks inside service) | `risk_audit.list_recommendations` | test_risk_audit |
| POST | `/api/recommendations/{rec_id}/apply` | signed-in session (checks inside service) | `risk_audit.apply_recommendation` | test_risk_audit |
| POST | `/api/recommendations/{rec_id}/dismiss` | signed-in session (checks inside service) | `risk_audit.dismiss_recommendation` | test_risk_audit |
| POST | `/api/requests` | signed-in session (checks inside service) | `governance.create_request` | test_governance, test_tenancy |
| POST | `/api/requests/{request_id}/cancel` | signed-in session (checks inside service) | `governance.cancel_request` | test_governance, test_tenancy |
| POST | `/api/requests/{request_id}/decision` | signed-in session (checks inside service) | `governance.decide_request` | test_governance, test_tenancy |
| POST | `/api/reviews` | signed-in session (checks inside service) | `governance.create_campaign` | test_governance, test_tenancy |
| POST | `/api/reviews/{campaign_id}/items/{item_id}/decision` | signed-in session (checks inside service) | `governance.decide_review_item` | test_governance, test_tenancy |
| GET | `/api/risks/meta` | signed-in session (checks inside service) | `risk_audit.risk_meta` | test_risk_audit |
| POST | `/api/risks/scan` | signed-in session (checks inside service) | `risk_audit.run_scan` | test_risk_audit |
| GET | `/api/risks/{finding_id}/history` | signed-in session (checks inside service) | `risk_audit.history` | test_risk_audit |
| POST | `/api/risks/{finding_id}/notes` | signed-in session (checks inside service) | `risk_audit.add_note` | test_risk_audit |
| GET | `/api/risks/{finding_id}/options` | signed-in session (checks inside service) | `risk_audit.remediation_options` | test_risk_audit |
| POST | `/api/risks/{finding_id}/remediate` | signed-in session (checks inside service) | `risk_audit.remediate` | test_risk_audit |
| POST | `/api/risks/{finding_id}/status` | signed-in session (checks inside service) | `risk_audit.set_status` | test_risk_audit |
| GET | `/api/state` | signed-in session (checks inside service) | `governance.state` | test_governance, test_tenancy |
| PUT | `/api/system/demo-clock` | signed-in session (checks inside service) | `governance.set_demo_clock` | test_governance, test_tenancy |
| GET | `/api/system/jobs` | signed-in session (checks inside service) | `emergency.job_history` | test_emergency_jobs |

Unauthenticated endpoints, all intended: `/health/live`, `/health/ready`, `/auth/login`, `/auth/activate`, `/auth/password/forgot`, `/auth/password/reset`, `/orgs/registration`, `/orgs/register`. Rate limits apply to login, activation, reset, register and MFA verification.

## Findings on endpoints
| Severity | Finding | Evidence |
|---|---|---|
| **Medium** | `GET /api/system/jobs` returns `job_runs`, a platform table outside RLS. Every organisation administrator sees every tenant's job runs, including error text naming other organisations' IDs (`org 7: RuntimeError`), and platform-wide change counts. Cross-tenant information leak. | `routes/emergency.py:114`, `jobs/scheduler.py` |
| **High** (SaaS) | Connector `host`/`port` are tenant-controlled, with no deny-list. A workspace administrator can make the PRIVEX server connect to internal addresses: loopback, the Compose network (`db:5432`, PRIVEX's own database), cloud metadata IPs, private ranges. Error text and latency allow probing. Self-service registration (on outside production) makes this reachable by anyone who registers. **Server-side request forgery.** | `routes/connectors.py` (pattern only), `services/connectors.py` |
| Low | `GET /api/health/ready` is public and returns the Alembic revision | `routes/health.py:43` |
| Low | `GET /api/recommendations` is unused by the UI, which generates recommendations client-side | FRONTEND_AUDIT |
| Info | `POST /api/org/databases` and `/api/org/departments` have no UI | FRONTEND_AUDIT |
| Info | No unused or duplicate route paths found. Every mutating route is protected by session + CSRF + Origin. | Introspection |

## Services (business logic)
| Service | Responsibility | Status |
|---|---|---|
| `auth`, `mfa` | Sign-in, lockout, sessions, tokens, TOTP, recovery codes, policy | REAL (tests) |
| `tenancy`, `inventory`, `purge`, `org_policy` | Organisations, members, roles, settings, departments/databases, retention purge, effective policy | REAL (tests) |
| `governance`, `people`, `reviews`, `emergency`, `lifecycle` | Requests, approvals (single/dual), grants, extensions, JML, reviews, break-glass, expiry and SLA | REAL (tests) |
| `risk`, `remediation`, `recommendations` | Detection rules, scoring, reconciliation, remediation, recommendations | REAL; usage-based rules depend on demo telemetry |
| `connectors` + `adapters/postgres.py` | Connector lifecycle, automatic revoke on expiry | REAL for PostgreSQL |
| `adapters/mysql|mssql|oracle|mongodb.py`, `check_health`, `run_operation` | Phase 13 | UNVERIFIED (uncommitted) |
| `audit` | Per-tenant hash chain, verification | REAL |
| `snapshot` | Role- and tenant-scoped state for the SPA | REAL; audit capped at 2,000 events |
| `seed` | Demo organisation (demo mode only) | SIMULATED by design |
| `mailer` | Console only | PLANNED (no provider) |

## Background jobs
Scheduler: one loop per API process. A session-level advisory lock on a dedicated autocommit connection, then each job **once per organisation** in a tenant-bound transaction. Failures are isolated per tenant and recorded in `job_runs`.

| Job | Purpose | Status |
|---|---|---|
| `grant_expiry` | Expire temporary grants; notify | REAL |
| `emergency_expiry` | End break-glass sessions; require review | REAL |
| `expiry_revocation` | Revoke expired grants in managed databases and verify; incident on failure | REAL (PostgreSQL) |
| `connector_health` | Periodic connection checks (uncommitted) | UNVERIFIED |
| `request_sla` | Expire stale requests | REAL |
| `review_deadlines` | Campaign deadlines | REAL |
| `risk_reassessment` | Re-run detection and reconcile findings | REAL |
| `housekeeping` | Prune login attempts, old sessions and tokens (never audit) | REAL |

Not pruned anywhere: `notifications`, `job_runs`, `approval_records`, audit (retention not enforced).

## Error handling, logging and limits
- **Errors:** JSON envelope `{error: {code, message, details}}`. 500s are generic with a request id; database outage → 503.
- **Logging:** structured JSON. Secrets are not logged; connector errors are sanitised in the uncommitted code.
- **Development-only exception:** the console mailer prints password-reset links to the API log when delivery is enabled.
- **Rate limits:** in-process (per API worker); not shared across replicas.
- **External integrations:** none besides governed databases (no e-mail, webhooks, SSO or payments).
