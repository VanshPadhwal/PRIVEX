# PRIVEX API reference

All endpoints are under `/api` and exchange JSON. In development, interactive OpenAPI docs are served at `/api/docs` and the schema at `/api/openapi.json`. Both are **disabled in production**.

## Conventions

**Authentication.**
- `POST /api/auth/login` sets two cookies:
  - `privex_session`: HttpOnly, path `/api`, Secure in production, SameSite=Lax. An opaque random token; the server stores only its SHA-256 hash.
  - `privex_csrf`: readable by the page; used for the CSRF check.
- Sessions end after 30 minutes idle or 12 hours absolute, whichever comes first.

**CSRF.** Every request that is not GET must:
- send `X-CSRF-Token` equal to the `privex_csrf` cookie (double submit), and
- if it carries an `Origin` header, come from the API's own origin or a configured `PRIVEX_CORS_ORIGINS` entry.

Otherwise the response is 403 (`csrf_failed` or `bad_origin`).

**Authorisation** is decided on the server from the session. Nothing the client sends about roles is trusted. Who may call what: [AUTHORIZATION_MATRIX.md](AUTHORIZATION_MATRIX.md).

**Request bodies** are validated strictly:
- Unknown fields are rejected, so `status` or `approved_by` cannot be smuggled in (mass assignment).
- Identifiers must match engine-safe patterns.
- Bodies over 1 MiB are rejected with 413.

**Errors** always have this shape:
```json
{ "error": { "code": "forbidden", "message": "Human-readable reason", "details": [{ "field": "…", "message": "…" }] } }
```
| Status | Codes | Meaning |
|---|---|---|
| 401 | `not_authenticated`, `session_expired` | No valid session |
| 403 | `forbidden`, `csrf_failed`, `bad_origin` | Authenticated but not allowed |
| 404 | `not_found` | Missing, or hidden from you |
| 409 | `conflict`, `already_decided` | State changed meanwhile (e.g. another approver decided first) |
| 413 | `payload_too_large` | Body over 1 MiB |
| 422 | `validation_error`, `policy_violation`, `connector_error` | Invalid input or a governance rule refused it |
| 429 | `rate_limited` | Too many attempts (sign-in throttling, write limits) |
| 500 | `internal_error` | Unexpected; details are only in the server log, matched by the `X-Request-ID` header |
| 503 | `database_unavailable`, `unavailable` | PRIVEX's database (or, from nginx, the API) is unreachable. Temporary; see `Retry-After`. |

Every response carries `X-Request-ID` and security headers. HSTS is added in production.

## Endpoints

### Health
| Method | Path | Notes |
|---|---|---|
| GET | `/health/live` | Process is up |
| GET | `/health/ready` | Database reachable **and** schema at the latest migration (503 otherwise) |

### Authentication and accounts
| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/auth/login` | anyone | `{email, password}`. Throttled per account and per IP; locks the account for 15 min after 5 failures. Wrong password and unknown email look identical. |
| POST | `/auth/logout` | signed in | Ends this session |
| POST | `/auth/logout-all` | signed in | Ends every session of the account |
| GET | `/auth/me` | signed in | Identity, role, permissions, custom role, organisation, owned databases, session expiry |
| POST | `/auth/password/change` | signed in | `{current_password, new_password}`; ends the other sessions |
| POST | `/auth/password/forgot` | anyone | `{email}`; same response whether or not the account exists |
| POST | `/auth/password/reset` | token holder | `{token, new_password}`; single-use token |
| POST | `/auth/activate` | token holder | `{token, new_password}`; activates a new account |
| POST | `/auth/mfa/setup` | signed in | Generates a TOTP secret, returned once with an `otpauth://` URI |
| POST | `/auth/mfa/enable` | signed in | `{code}`; turns MFA on, returns 10 recovery codes once, ends other sessions |
| POST | `/auth/mfa/verify` | pending session | `{code}` or `{recovery_code}`; completes sign-in. 5 failures end the session. Rate-limited. |
| GET | `/auth/mfa` | signed in | `{enabled, enabledAt, recoveryCodesLeft, requiredByOrganisation}` |
| POST | `/auth/mfa/disable` | signed in | `{password, code}`; refused while the organisation requires MFA |
| POST | `/auth/mfa/recovery-codes` | signed in | `{code}`; replaces the recovery codes |
| GET / DELETE | `/auth/sessions[/{id}]` | signed in | Own active sessions (devices); end one |
| GET | `/auth/login-history` | signed in | Own last 50 sign-in attempts |
| POST | `/admin/accounts/{id}/mfa/reset` | `members.manage` | Lost device: removes the member's second factor and ends their sessions |

Sessions waiting for a second factor answer `401 mfa_required`, and sessions whose organisation requires MFA set-up answer `403 mfa_enrollment_required`, on every endpoint except `/auth/me`, `/auth/logout` and `/auth/mfa*`. An organisation IP allowlist answers `403 ip_not_allowed`. See [IDENTITY.md](IDENTITY.md).
| GET | `/admin/accounts` | `members.manage` | List accounts of the organisation |
| POST | `/admin/accounts` | `members.manage` | Create an account for an existing employee (no password; returns an activation link). Only owners may create owners. Plan user limit applies. |
| POST | `/admin/accounts/{id}/activation-link` | `members.manage` | Issue a new one-time link |
| PUT | `/admin/accounts/{id}/active` | `members.manage` | Enable or disable sign-in (ends sessions) |
| PUT | `/admin/accounts/{id}/role` | `members.manage` | `{app_role, custom_role_id}`. Roles: `org_owner`, `governance_admin`, `db_admin`, `security_officer`, `auditor`, `employee`. Only owners grant or remove `org_owner`; the last owner and the last administrator cannot be demoted; ends the member's sessions. |
| POST | `/admin/accounts/{id}/revoke-sessions` | `members.manage` | Force sign-out |

### Organisations (multi-tenancy; see [TENANCY.md](TENANCY.md))
| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/orgs/registration` | anyone | `{enabled, plans}` |
| POST | `/orgs/register` | anyone (if enabled) | `{organization_name, slug, owner_name, owner_email, password}`. Creates the workspace and its owner and signs the owner in. Rate-limited. 409 if the address or e-mail is unavailable. |
| GET | `/org` | signed in | The caller's organisation: plan, limits, usage, policy settings, status |
| PATCH | `/org` | `org.manage` | `{name?, settings?}`. Settings are validated and can only tighten platform limits. |
| GET | `/org/members` | `members.manage` | Members and their roles |
| POST | `/org/invitations` | `members.manage` | `{name, email, app_role, department_id?, title?}`. Adds the person to the directory and returns a one-time activation link. E-mail must be unused platform-wide and on an allowed domain. |
| DELETE | `/org/members/{account_id}` | `members.manage` | Deactivates the account and ends its sessions; records stay |
| GET | `/org/roles` | signed in | Permission catalogue, built-in roles, custom roles |
| POST / PUT / DELETE | `/org/roles[/{id}]` | `members.manage` | Custom roles. `org.manage` is never allowed; a role still assigned cannot be deleted. |
| POST | `/org/departments` | `governance.admin` | `{name, code, description?}` |
| POST | `/org/databases` | `governance.admin` | Register a governed database with its primary data owner |
| GET | `/org/connector-destinations` | `connectors.manage` or `org.manage` | Approved, pending, rejected and revoked connector destinations of the organisation |
| POST | `/org/connector-destinations` | `connectors.manage` or `org.manage` | `{engine, kind: hostname\|ip\|cidr, value, port, justification}`. Hard-blocked, invalid, public CIDR or out-of-ceiling requests are refused (`destination_blocked`, `destination_invalid`, `approval_scope_invalid`). |
| POST | `/org/connector-destinations/{id}/decision` | `org.manage`, not the requester | `{approve, comment}`; a rejection needs a comment |
| PATCH | `/org/connector-destinations/{id}` | `connectors.manage` or `org.manage` | Changing what it covers sets it back to `pending` |
| POST | `/org/connector-destinations/{id}/revoke` | `org.manage` | Connections to it stop immediately |
| POST | `/org/deletion` | `org.manage` | `{confirm_slug}`. The workspace becomes `pending_deletion` and every session ends; the operator purges it after 30 days. |

### Governance
| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/state` | signed in | The app snapshot, **scoped to the caller** (employees see their own requests, grants, findings and audit events). Includes `demoMode` so the UI can label demo data. |
| POST | `/requests` | signed in | Request access for yourself (an admin may request for others) |
| POST | `/requests/{id}/cancel` | requester, admin | |
| POST | `/requests/{id}/decision` | data owner of the database, admin; never the requester | `{approve, comment, duration_hours?, override_duration?}`; a rejection needs a comment; the duration can only be shortened |
| POST | `/grants/{id}/revoke` | holder, data owner, admin | |
| POST | `/grants/{id}/modify` | admin | Narrow privileges or scope |
| POST | `/grants/{id}/extensions` | holder, admin | Temporary personal grants only |
| POST | `/extensions/{id}/decision` | data owner, admin; not the requester | |
| POST | `/reviews` | admin | Create a certification campaign |
| POST | `/reviews/{c}/items/{i}/decision` | assigned reviewer, admin | Keep / revoke / modify |
| POST | `/people` | admin | Joiner (with group memberships) |
| POST | `/people/{id}/transfer` | admin | Mover |
| POST | `/people/{id}/offboard` | admin | Leaver: revokes access and disables sign-in |
| PUT | `/people/{id}/status` | admin | Suspend or reinstate |
| POST | `/people/{id}/memberships` | admin | Add or remove a group or role |
| POST | `/notifications/{id}/read`, `/notifications/read-all` | recipient | |
| PUT | `/system/demo-clock` | admin, **demo mode only** | `{offset_hours}`; shifts business time to demonstrate expiry |

### Risk, recommendations and audit
| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/risks/meta` | signed in | Rule catalogue and thresholds |
| POST | `/risks/scan` | admin | Runs detection and reconciles findings |
| GET | `/risks/{id}/options` | admin | Remediation options with impact preview |
| POST | `/risks/{id}/remediate` | admin | Applies an option (recorded in PRIVEX; database changes go through connector operations) |
| POST | `/risks/{id}/status` | admin | Status change with a note of at least 10 characters |
| POST | `/risks/{id}/notes`, GET `/risks/{id}/history` | admin, the person the finding is about, the data owner of its database | Hidden (404) from everyone else |
| GET | `/recommendations` | admin | Least-privilege recommendations |
| POST | `/recommendations/{id}/apply`, `/dismiss` | admin | |
| GET | `/audit` | signed in | Paged (`before_seq`, `limit`). Scoped for non-admins; IP addresses only for admins |
| GET | `/audit/verify` | admin | Recomputes the hash chain; reports the first broken event and the head hash |

### Emergency (break-glass) access and jobs
| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/emergency` | signed in, for yourself | On-call responders (policy groups) activate immediately; others create a request that needs approval. At most 8 hours; no ADMIN or DROP. |
| POST | `/emergency/{id}/decision` | data owner, admin; not the requester | |
| POST | `/emergency/{id}/revoke` | holder, data owner, admin | |
| POST | `/emergency/{id}/actions` | holder | Log what was done during the session |
| POST | `/emergency/{id}/review` | data owner, admin; not the holder | Mandatory post-incident review |
| GET | `/emergency/policy` | signed in | Who may self-activate |
| PUT | `/emergency/policy/groups` | admin | Audited |
| GET | `/system/jobs` | admin | Recent background job runs |

### Database connectors
| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/connectors/capabilities` | signed in | Engine matrix. Only PostgreSQL is implemented; the others are designs. |
| GET | `/connectors` | admin; data owners see their databases | Secrets are never returned |
| POST | `/connectors` | admin | Starts `read_only`; unsupported engines → 422 |
| PATCH | `/connectors/{id}` | admin | Rotate the secret, switch `read_only`/`managed`, disable, or re-point (`host`, `port`, `dbname`, `username`, `ssl_mode`). Re-pointing resets the connection to untested and read-only. |
| POST | `/connectors/{id}/test`, `/discover` | admin, data owner | Read-only transactions with a statement timeout |
| GET | `/connector-operations` | admin; data owners see theirs | |
| POST | `/connector-operations` | admin, data owner | Plan `{grant_id, kind: grant\|revoke, target_role}`. Generates the SQL; nothing runs. |
| POST | `/connector-operations/{id}/decision` | data owner, admin; **not the planner** | |
| POST | `/connector-operations/{id}/execute` | data owner, admin | `{confirm: true, confirm_text}`. The connection must be `managed`; high-risk plans need `confirm_text = "EXECUTE <id>"`. Executes and then verifies. |
| POST | `/connector-operations/{id}/verify` | data owner, admin | Re-reads privileges to detect drift |

### Connector destination errors
Connector endpoints (`test`, `discover`, plan, execute, verify) refuse a connection with HTTP 422 and one of these codes. `details` explains why.

| Code | Meaning |
|---|---|
| `destination_not_approved` | No approval of your organisation matches the engine, host and port |
| `destination_pending`, `destination_rejected`, `destination_revoked` | The matching entry has that status |
| `destination_blocked` | Never allowed (`details.category`: loopback, metadata, link_local, multicast, unspecified, broadcast, reserved, infrastructure) |
| `destination_mixed_dns` | The host name resolves to both public and private addresses |
| `destination_outside_private_ceiling` | Private address outside the operator's networks |
| `destination_unresolvable`, `destination_invalid` | DNS failure / malformed host |

