# Report 5: Database audit

Sources:
- the SQLAlchemy metadata, introspected without a database connection;
- the Alembic migrations;
- the RLS migration;
- `test_models_match_migrations`, which passed in the last full run on 1 Dec.

The live database was **not** queried: the Docker engine was stopped, and the audit did not connect to user data.

## Summary
| Item | Value |
|---|---|
| Tables (models) | **43**: 3 platform tables (`organizations`, `login_attempts`, `job_runs`) and 40 tenant tables with `org_id` (including `system_settings`) |
| Migrations | `0c517f73a58b` initial → `67952e735c06` risk types → `0550cf266c70` emergency approval → `934cb8f0b33b` multi-tenancy/RLS → `7663f3becad6` identity (all committed, applied to the deployment on 1 Dec) → `82c565016d41` connector framework (**uncommitted, not applied**) |
| Migration safety | Every migration is additive or uses constant defaults. The tenancy migration backfills without rewriting audit rows. Downgrades exist; the tenancy downgrade refuses when more than one organisation exists. Upgrade → downgrade → upgrade round-trip is tested. |
| Row-Level Security | `tenant_isolation` policy on every tenant table (39 at Phase 11 + `mfa_recovery_codes`). Runtime role `privex_app` is not the owner and has NOBYPASSRLS. Inserts default `org_id` to `privex_current_org()`, which raises without a tenant context. |
| Audit protection | `audit_events` append-only by trigger (UPDATE/DELETE/TRUNCATE) **and** by privilege (runtime role has SELECT, INSERT only); per-organisation hash chains |

## Tables by domain
| Domain | Tables |
|---|---|
| Platform | organizations, login_attempts, job_runs |
| Identity | user_accounts, sessions, auth_tokens, mfa_recovery_codes, org_roles |
| Directory | departments, department_baseline_groups, employees, employee_activity, groups, group_members, governance_roles, role_parents, group_roles, employee_roles |
| Inventory | databases, database_owners, db_schemas, db_tables, db_columns, activity_daily |
| Access | access_requests, approval_records, access_grants, grant_extensions |
| Governance | risk_findings, risk_finding_grants, risk_finding_notes, risk_finding_history, risk_remediations, review_campaigns, review_items, emergency_sessions, emergency_actions, notifications, dismissed_recommendations |
| Platform/ops | audit_events, db_connections, connector_operations, system_settings |

Integrity rules enforced in the database (examples):
- CHECK constraints for every status/enum column;
- no self-approval (`access_requests`, `connector_operations`);
- break-glass duration cap;
- privilege arrays limited to the PRIVEX vocabulary;
- custom roles can never include `org.manage`;
- per-organisation unique names and keys.

## Findings
| Severity | Finding | Detail |
|---|---|---|
| Medium | **Foreign keys are not tenant-scoped.** Every FK references the global `id` only, not `(org_id, id)`. RLS checks a row's own `org_id`, but PostgreSQL FK checks ignore RLS, so a code path that trusted an id without looking it up could link rows across tenants. Today services look ids up through RLS first (cross-tenant ids resolve to "not found"; covered by 12 adversarial tests), so this is a defence-in-depth gap, not a known exploit. | All 40 tenant tables |
| Medium | **`job_runs` is a platform table exposed to tenant administrators** through `GET /api/system/jobs` (see BACKEND_API_AUDIT). | `models/platform.py` |
| Medium | **Audit retention is not enforced.** `organizations.audit_retention_days` is set per plan but nothing archives or prunes events, so audit, notifications and approval records grow without bound. Only the operator purge on deletion removes tenant data. | `models/tenancy.py` |
| Low | **25 foreign-key columns have no supporting index.** Hot spots: `connector_operations.grant_id` (scanned for every expired grant by `expiry_revocation`, an N+1 pattern), `review_items.grant_id/employee_id/database_id`, `access_grants.request_id`, `risk_findings.database_id`. Full list below. | Metadata analysis |
| Low | **Sequences are shared by all tenants.** Ids are globally unique, and gaps reveal platform-wide volume. Documented trade-off. | TENANCY.md |
| Low | **Demo seed uses fixed ids** (`E001`, `DB01`, …), so it can be loaded into only one organisation per database. Documented. | `services/seed.py` |
| Low | **`activity_daily` and `employee_activity` are filled only by the demo seed.** No collection pipeline exists, so usage-based risk rules have no real input outside demo. | `services/seed.py` |
| Info | **One leftover empty test database** (`privex_m_5bf3c2d101fd`) on the development server, from an interrupted migration test. Safe to drop with approval. | Development PostgreSQL |
| Info | **Uncommitted migration `82c565016d41`** adds connection options and health columns, the `partially_applied` status and the `connector_partial_state` risk type. Additive; not applied anywhere except disposable test databases. | `alembic/versions/20261201_82c565016d41_*` |

### Foreign-key columns without a leading index (25)
`departments.head_id`, `databases.department_id`, `employees.manager_id`, `employees.owner_id`, `access_grants.request_id`, `access_grants.emergency_id`, `access_requests.grant_id`, `activity_daily.database_id`, `governance_roles.database_id`, `groups.department_id`, `groups.owner_id`, `user_accounts.custom_role_id`, `connector_operations.grant_id`, `department_baseline_groups.group_id`, `emergency_sessions.grant_id`, `emergency_sessions.database_id`, `employee_roles.role_id`, `group_roles.role_id`, `review_items.grant_id`, `review_items.database_id`, `review_items.employee_id`, `risk_findings.database_id`, `risk_findings.group_id`, `role_parents.parent_role_id`, `risk_finding_grants.grant_id`.

## Tenant isolation assessment
Strong:
- **Database-enforced RLS** under a non-owner role.
- **Transaction-local context** (cannot leak through pooled connections).
- **Raising insert default**, so rows can't be written without a tenant.
- **SECURITY DEFINER lookups** that return only `(id, org_id)` before authentication.
- **Per-tenant audit chains.**
- **Adversarial tests:** the whole suite runs as the RLS-bound role.

Weak points:
- `job_runs` exposure;
- global foreign keys;
- shared sequences;
- `login_attempts` is platform-wide. It is read only by the caller's own e-mail, which is acceptable.
