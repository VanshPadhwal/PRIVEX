# Multi-tenancy (Phase 11)

PRIVEX is multi-tenant: every customer organisation has its own **workspace**, and nothing in one workspace (people, databases, grants, requests, findings, connections, settings, notifications, audit trail) is visible to or changeable from another.

## How isolation is enforced

Isolation is enforced by PostgreSQL itself, with application checks layered on top.

| Layer | Mechanism |
|---|---|
| Schema | Every tenant table has `org_id NOT NULL REFERENCES organizations`. Unique constraints that were global (department, group, role and database names, employee e-mail, risk keys, audit event ids) are now per organisation. |
| Row-Level Security | Each tenant table (37 tables plus `system_settings` and `org_roles`) has `ENABLE ROW LEVEL SECURITY` and the policy `tenant_isolation`: `USING (org_id = privex_org()) WITH CHECK (org_id = privex_org())`. |
| Tenant context | `privex_org()` reads the transaction-local setting `privex.org_id`. The API sets it at the start of every transaction from the server-side session (`app/db/session.py`, SQLAlchemy `after_begin` hook). It is transaction-local (`set_config(..., true)`), so a pooled connection never carries a previous tenant. |
| Inserts | `org_id` defaults to `privex_current_org()`, which **raises** when no context is set. Code cannot create orphaned or mis-attributed rows. |
| Runtime role | The API connects as `privex_app`: not the table owner and `NOBYPASSRLS`, so the policies always apply. `privex grant-app-role` and the startup check (`runtime_role_problems`) refuse or report a role that bypasses RLS. |
| Pre-authentication | Sign-in, session and token lookups happen before a tenant is known. They go through three `SECURITY DEFINER` functions (`privex_auth_account`, `privex_auth_session`, `privex_auth_token`) that return only `(id, org_id)`. The session is then bound to that organisation. |
| Application | Services keep their ownership and role checks. Identifiers from another tenant are simply invisible, so the API answers *404 not found*, never *403*, and error messages never name the other tenant. |

A missing filter in application code therefore cannot leak data: the database returns no rows from other organisations, and refuses writes to them.

### Identifiers
Record ids (`E001`, `REQ-1018`, `DB-0001`) come from sequences shared by all tenants, so they are globally unique and cannot collide. The demo seed uses fixed ids and can be loaded into one organisation per database; it never moves a sequence backwards.

### Audit trail
Each organisation has **its own hash chain**. Event ids (`EVT-10001`, …) and the chain position (`org_seq`) count from 1 per organisation; the global `seq` only orders events. Version-2 hashes also cover `org_id`, `org_seq` and `hash_version`, so an event cannot be moved to another tenant's chain without detection. Events written before the upgrade (version 1) still verify unchanged.

Failed sign-ins for an e-mail address that belongs to no organisation cannot go into any tenant's trail. They are recorded in the platform table `login_attempts` and the security log instead.

### Background jobs
The scheduler runs each job once **per organisation**, in a transaction bound to that tenant. A job sees and changes only that tenant's rows, and one tenant's failure does not stop the others.

Each run is recorded in `job_runs` **for its organisation**: an `org_id` column with row-level security, added by the 9 Dec 2026 audit fix S3. `GET /api/system/jobs` therefore shows an administrator only their own organisation's runs. Older platform-wide rows have no organisation and are visible to no tenant.

## Organisations

| Field | Meaning |
|---|---|
| `slug` | Workspace address (3–48 lower-case letters, digits, hyphens). Unique; some addresses are reserved. |
| `status` | `active`; `suspended` (by the operator); or `pending_deletion` (requested by the owner). The last two end every session and block sign-in. |
| `plan` | `starter`, `professional`, `business` or `enterprise`. Plans currently set **usage limits only**; billing is not implemented (Phase 22). |
| `max_users`, `max_connections` | Limits enforced when accounts are created or invited and when connections are added (`plan_limit` error). NULL means unlimited. |
| `settings` | Validated tenant policy. It can only **tighten** platform limits: minimum justification length, privileged-access and break-glass hours, approval-reminder SLA, allowed e-mail domains for invitations. |

### Roles and permissions
One sign-in identity (e-mail) belongs to exactly one organisation.

| Role | Permissions |
|---|---|
| Organisation owner (`org_owner`) | Everything, including workspace settings and deletion (`org.manage`) |
| Administrator (`governance_admin`) | Everything except `org.manage` |
| Database administrator (`db_admin`) | `connectors.manage`, `connectors.execute`, `org.read_all` |
| Security officer (`security_officer`) | `risk.manage`, `reviews.manage`, `audit.read`, `org.read_all` |
| Auditor (`auditor`) | `audit.read`, `org.read_all` (read-only) |
| Employee (`employee`) | None beyond requesting access and seeing their own |

Data owners decide on access to the databases they own, whatever their role.

**Custom roles** (`org_roles`) are named permission sets an organisation defines; one can be added to any member on top of their built-in role. `org.manage` can never be part of a custom role, and a database CHECK constraint enforces this too. Changing a member's role or a custom role's permissions ends the affected sessions, so the new permissions apply at once.

Guards:
- Only an owner can create, promote or remove an owner.
- The last active owner and the last active administrator cannot be removed or demoted.
- Nobody can change their own role.

## Lifecycle

| Step | How | Notes |
|---|---|---|
| Register | `POST /api/orgs/register` (self-service) or `privex create-org` (operator) | Self-service is enabled outside production only, unless `PRIVEX_PUBLIC_REGISTRATION=true`. Without an e-mail provider, sign-up cannot verify that the registrant owns the address. |
| Invite members | Settings → Members → Invite (`POST /api/org/invitations`) | Adds the person to the directory and returns a one-time activation link (shown once, stored only as a hash). |
| Remove a member | `DELETE /api/org/members/{id}` | Deactivates the account and ends its sessions. Directory record, grants and audit history stay; revoking the person's database access is the Leaver workflow. |
| Suspend / reactivate | `privex org suspend|reactivate --slug … --reason …` | Platform operator only. Audited in the tenant's chain. |
| Request deletion | Owner: Settings → Delete workspace (`POST /api/org/deletion`, typed confirmation) | Status becomes `pending_deletion`, every session ends, and `retention_until` is set 30 days ahead. The operator can reactivate the workspace until then. |
| Purge | `privex org purge --slug …` (operator, owner database account) | Allowed only after `retention_until`, and only for workspaces that requested deletion. Deletes every row of the tenant, including its audit chain, in one transaction. The append-only trigger is disabled and re-enabled inside that transaction. Other tenants are untouched. |

## Operator commands

```sh
uv run privex create-org --name "Acme Bank" --slug acme-bank --owner-email cio@acme.test --owner-name "Ada Lovelace" --plan business --activation-link
uv run privex org list
uv run privex org suspend --slug acme-bank --reason "Contract ended"
uv run privex org reactivate --slug acme-bank --reason "Renewed"
uv run privex verify-audit                    # every organisation's chain
uv run privex create-admin --org acme-bank --email sec@acme.test --name "Sec Admin"
```

## Upgrading an existing single-tenant installation

Migration `934cb8f0b33b` assigns all existing data to organisation 1:
- named *Veridian Finserv (demo)* (`veridian-demo`) when demo data is present;
- otherwise *Default organisation* (`default`).

The first active administrator becomes its owner. Audit rows are **not rewritten**: the new columns are added with constant defaults, a catalogue-only change. Take a backup first (`deploy/backup.sh`).

Rollback:
- The migration's downgrade works only while a single organisation exists. Events written after the upgrade do not verify under the old code.
- In production, roll back by restoring the pre-upgrade backup ([BACKUP_RECOVERY.md](BACKUP_RECOVERY.md)).

## Tests

`backend/tests/test_tenancy.py` contains 16 adversarial tests:
- the two workspaces' snapshots and audit trails contain nothing of each other;
- 12 cross-tenant writes and reads with manipulated ids all fail, with nothing changed;
- swapped session cookies resolve only to their own tenant;
- SQL as the runtime role: no context means no rows and no inserts; writes into, or moves to, another tenant are refused; the lookup functions reveal only `(id, org_id)`;
- the tenant context does not survive a transaction;
- e-mail uniqueness across the platform does not reveal where an address is used;
- invitations, role limits, owner protection and custom roles;
- plan limits, policy tightening and validation;
- suspension, deletion, retention and purge;
- per-tenant background jobs;
- registration can be disabled;
- the operator CLI.

The whole backend suite runs the application as a non-owner, `NOBYPASSRLS` role, so every test exercises RLS.

## Known limits
- One e-mail belongs to one organisation. Membership in several workspaces with one identity is not supported yet.
- Sequences are shared, so a tenant can infer roughly how many records exist platform-wide from id gaps. No data is exposed.
- No e-mail provider: invitations and activations are handed over as links.
- The operator CLI is the platform-administration interface; there is no operator web console.
