# PRIVEX database schema (PostgreSQL 16)

The schema is created by a single Alembic migration, `backend/alembic/versions/*_initial_schema.py`. The models live in `backend/app/models/`. A test fails if the models and migrations drift apart.

## Conventions
- **Identifiers.** Domain entities keep the prototype's readable ids (`E001`, `DB01`, `A12`, `REQ-1001`, `RSK-005`, `EMG-001`, `CMP-001`, `EVT-10001`). New ids come from sequences: `seq_employee`, `seq_request`, `seq_grant`, `seq_extension`, `seq_risk`, `seq_emergency`, `seq_notification`, `seq_campaign`.
- **Enumerations** are `varchar` columns with `CHECK … IN (…)` constraints, which are easier to evolve than PostgreSQL enums.
- **Privileges** are a `text[]` checked by `privileges <@ ARRAY['SELECT','INSERT','UPDATE','DELETE','EXECUTE','CREATE','ALTER','DROP','ADMIN']`, and must not be empty.
- **Timestamps** are `timestamptz`. `created_at` and `updated_at` are maintained by defaults.
- Constraint names follow a fixed naming convention (`pk_`, `fk_`, `uq_`, `ck_`, `ix_`).

## Tables
| Area | Table | Purpose / notable constraints |
|---|---|---|
| Directory | `departments` | Departments; `head_id → employees` (cyclic FK added after both tables) |
| | `department_baseline_groups` | Groups every joiner of a department receives |
| | `employees` | People, shared and service accounts; `status`, `account_type` checks; self-references for manager and owner |
| | `employee_activity` | Usage telemetry; `source` = `demo` (seeded) or `observed` |
| | `groups`, `group_members`, `group_roles` | Teams, memberships, roles granted to teams |
| | `governance_roles`, `role_parents`, `employee_roles` | Roles, role nesting, direct role assignments |
| Identity | `user_accounts` | One sign-in account per human employee; `app_role` check; Argon2id hash; lockout fields |
| | `sessions` | Server-side sessions (token and CSRF hashes only), expiry and revocation |
| | `login_attempts` | Per-email and per-address attempt history (throttling) |
| | `auth_tokens` | Activation and reset tokens (hash only, single use, expiry) |
| Inventory | `databases`, `database_owners` | Governed databases (engine, environment, criticality and sensitivity checks); owners, one primary |
| | `db_schemas`, `db_tables`, `db_columns` | Catalogue; unique names per parent; `data_class` check |
| | `activity_daily` | Daily sessions and queries per database (demo telemetry unless `source='observed'`) |
| Access | `access_grants` | Grants to an employee, group or role. Checks: privileges valid; table needs schema; temporary needs expiry; revoked needs time. Partial index on active expiries |
| | `grant_extensions` | Extension requests (1–720 h check) |
| | `access_requests` | Requests. Checks: justification ≥ 20 characters; decision recorded when decided; **requester ≠ decider**. `version` column; partial index on pending |
| | `approval_records` | Immutable decision log for requests, extensions, emergency reviews and connector operations |
| Risk | `risk_findings` | Unique detection `key`; type, severity and status checks; partial index on open findings |
| | `risk_finding_grants`, `risk_finding_notes` | Evidence links and analyst notes |
| | `risk_finding_history` | Status and severity history |
| | `risk_remediations` | Remediations applied (which option, by whom) |
| Reviews | `review_campaigns`, `review_items` | Certification campaigns and their per-permission items; decision checks |
| Emergency | `emergency_sessions` | Break-glass. Checks: `duration_hours BETWEEN 1 AND 8`; `expires_at ≤ activated_at + 8 h`; reason ≥ 20 characters; **reviewer ≠ requester** |
| | `emergency_actions` | Actions recorded during a session |
| Platform | `audit_events` | Hash-chained, append-only (see below) |
| | `notifications` | Per recipient (`NULL` = administrators); `dedupe_key` makes job notifications idempotent |
| | `dismissed_recommendations` | Least-privilege recommendations dismissed or applied |
| | `db_connections` | Connector configuration; secret encrypted at rest; mode `read_only` or `managed` |
| | `connector_operations` | Planned, approved, executed and verified permission changes against real databases; **requester ≠ approver** |
| | `system_settings` | Key/value settings (demo clock offset) |
| | `job_runs` | Background job history |

## Audit log protection
- `audit_events(seq PK, id, ts, effective_ts, actor_id, action, …, prev_hash, hash UNIQUE)`.
- `hash = SHA-256(canonical JSON of the event ‖ prev_hash)`. Appends take a transaction-scoped advisory lock, so the chain cannot fork.
- The triggers `audit_events_no_update` and `audit_events_no_truncate` raise an error on `UPDATE`, `DELETE` and `TRUNCATE`.
- `ts` is the server's wall-clock time. `effective_ts` is the business time: the demo clock, or the original time of imported demo history.

## Demo data
`uv run privex seed-demo` loads `backend/app/seed/demo_seed.json` into an empty database. The file is exported from the frontend seed with `npm run export-seed`. The loader:
- shifts every timestamp to the current time;
- marks people and databases with `is_demo = true` and telemetry with `source = 'demo'`;
- imports the seed's audit history into the chain, with details prefixed `[demo history]`;
- creates demo sign-in accounts with random per-install passwords, written to the git-ignored `backend/.demo-credentials`.

## Tenancy

`organizations` (platform table, no RLS) holds each workspace: slug, status, plan, usage limits, retention and validated settings. `org_roles` holds custom roles.

Every other governance table carries `org_id` (FK to `organizations`, indexed). Its default, `privex_current_org()`, raises without a tenant context. Row-Level Security policy `tenant_isolation` limits each table to `privex_org()`. `login_attempts` and `job_runs` are platform tables. Names, codes, e-mails and keys that used to be unique globally are unique per organisation; `user_accounts.email` stays unique platform-wide.

`audit_events` gained `org_seq` (per-organisation chain position, unique with `org_id`) and `hash_version` (1 = pre-tenancy, 2 = covers the organisation fields). New sequences: `seq_audit_event`, `seq_department`, `seq_database`. Details: [TENANCY.md](TENANCY.md).

## Database roles
| Role | Used by | Rights |
|---|---|---|
| Owner (`POSTGRES_USER`, via `PRIVEX_MIGRATION_DATABASE_URL`) | Alembic migrations, `privex grant-app-role`, backups | Owns every table, sequence and trigger |
| Runtime (`privex_app` in Compose, via `PRIVEX_DATABASE_URL`) | The API and its background jobs | `CONNECT`; `USAGE` on schema `public` (no `CREATE`); `SELECT, INSERT, UPDATE, DELETE` on governance tables; only `SELECT, INSERT` on `audit_events`; `SELECT` on `alembic_version`; `USAGE, SELECT, UPDATE` on sequences. Not a superuser, cannot create roles or databases, owns nothing, `NOBYPASSRLS` (subject to tenant isolation). `EXECUTE` on the tenant-context and sign-in lookup functions. |

`privex grant-app-role` is idempotent. The API container runs it after every `alembic upgrade head`, so tables added by later migrations are covered. Roles are cluster-wide and are not included in `pg_dump` output when restoring with `--no-privileges`.
