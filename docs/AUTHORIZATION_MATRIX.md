# PRIVEX authorisation matrix

Every rule below is enforced by the backend on every request.
- Identity and the application role come from the server session.
- *Database owner* comes from the `database_owners` table.
- Request bodies cannot change either: unknown fields are rejected.

The frontend hides or disables controls only for convenience.

**Tenancy.** Every rule applies inside the caller's organisation. PostgreSQL Row-Level Security makes other organisations' records invisible, so an identifier from another workspace yields 404. See [TENANCY.md](TENANCY.md).

**Roles.** "Governance admin" below means any holder of `governance.admin`, that is organisation owners and administrators. The delegated roles add narrower rights:

| Permission | Holders (built-in) | Grants |
|---|---|---|
| `org.manage` | owner | Workspace settings and policy, deletion request |
| `members.manage` | owner, administrator | Accounts, invitations, roles, custom roles |
| `connectors.manage` | owner, administrator, DB administrator | Create, configure, test and discover connections; plan operations |
| `connectors.execute` | owner, administrator, DB administrator | Approve and execute planned operations (never one they planned) |
| `risk.manage` | owner, administrator, security officer | Risk scan, finding status, notes, remediation |
| `reviews.manage` | owner, administrator, security officer | Create review campaigns; decide any review item (except about own access) |
| `audit.read` | owner, administrator, security officer, auditor | Full audit trail with IP addresses, chain verification |
| `org.read_all` | owner, administrator, DB administrator, security officer, auditor | Read the whole organisation's governance data (`GET /api/state`) |

Custom roles add any of these except `org.manage`.

**Legend.** ✔ allowed · ✖ refused (HTTP 403) · *own* = only for themselves · *owned DB* = only on databases they own.

| Operation | Endpoint | Governance admin | Database owner | Employee |
|---|---|---|---|---|
| Read scoped state | `GET /api/state` | everything | see visibility table | see visibility table |
| Submit access request | `POST /api/requests` | ✔ (also on behalf of others) | *own* | *own* |
| Cancel request | `POST /api/requests/{id}/cancel` | ✔ | *own* | *own* |
| Approve / reject request | `POST /api/requests/{id}/decision` | ✔ except own | *owned DB*, except own | ✖ |
| Revoke grant | `POST /api/grants/{id}/revoke` | ✔ | *owned DB* or *own* | *own* (relinquish) |
| Modify grant | `POST /api/grants/{id}/modify` | ✔ | ✖ | ✖ |
| Request extension | `POST /api/grants/{id}/extensions` | ✔ | *own* | *own* |
| Decide extension | `POST /api/extensions/{id}/decision` | ✔ except own | *owned DB*, except own | ✖ |
| Create review campaign | `POST /api/reviews` | ✔ | ✖ | ✖ |
| Decide review item | `POST /api/reviews/{c}/items/{i}/decision` | ✔ except own access | assigned reviewer, except own access | assigned reviewer, except own access |
| Joiner / Mover / Leaver, status, memberships | `/api/people/…` | ✔ (not on self for leaver/status) | ✖ | ✖ |
| Demo clock | `PUT /api/system/demo-clock` | ✔ (demo mode only) | ✖ | ✖ |
| Notifications read | `/api/notifications/…` | own + admin broadcasts | own | own |
| Account administration | `/api/admin/accounts/…` | ✔ (not own role/status; keeps ≥1 admin) | ✖ | ✖ |
| Run risk scan, change finding status, add notes, remediate | `/api/risks/…` | ✔ | ✖ | ✖ |
| View finding history | `GET /api/risks/{id}/history` | ✔ | findings on owned DBs or about self | about self |
| Recommendations list / apply / dismiss | `/api/recommendations…` | ✔ | ✖ | ✖ |
| Audit events | `GET /api/audit` | all (incl. client IP) | own + owned DBs | own |
| Verify audit chain | `GET /api/audit/verify` | ✔ | ✖ | ✖ |
| Break-glass activation (immediate) | `POST /api/emergency` | ✔ (also for others) | on owned DBs, *own* | *own*, only if in an eligible on-call group |
| Emergency request (needs approval) | `POST /api/emergency` | — | *own* on other DBs | *own* when not eligible |
| Approve / reject emergency request | `POST /api/emergency/{id}/decision` | ✔ except own | *owned DB*, except own | ✖ |
| End session early | `POST /api/emergency/{id}/revoke` | ✔ | *owned DB* or *own* | *own* |
| Record action during session | `POST /api/emergency/{id}/actions` | ✔ | *own* | *own* |
| Post-incident review | `POST /api/emergency/{id}/review` | ✔ except own | *owned DB*, except own | ✖ |
| Break-glass eligible groups | `PUT /api/emergency/policy/groups` | ✔ (audited as security setting) | ✖ | ✖ |
| Job history | `GET /api/system/jobs` | ✔ | ✖ | ✖ |
| Engine capability matrix | `GET /api/connectors/capabilities` | ✔ | ✔ | ✔ |
| List connections | `GET /api/connectors` | ✔ | *owned DB* | ✖ (empty list) |
| Create / update connection (secret, read-only ↔ managed, disable) | `POST`, `PATCH /api/connectors…` | ✔ | ✖ | ✖ |
| Test connection, discover permissions | `POST /api/connectors/{id}/test`, `/discover` | ✔ | *owned DB* | ✖ |
| Plan a database change | `POST /api/connector-operations` | ✔ | *owned DB* | ✖ |
| Approve / reject a database change | `POST /api/connector-operations/{id}/decision` | ✔ except own plan | *owned DB*, except own plan | ✖ |
| Execute (connection must be *managed*; typed confirmation for high risk) | `POST /api/connector-operations/{id}/execute` | ✔ | *owned DB* | ✖ |
| Re-verify (drift check) | `POST /api/connector-operations/{id}/verify` | ✔ | *owned DB* | ✖ |

## Policy rules enforced in services and by database constraints
- **No self-approval.** No one decides their own request, extension or break-glass review, governance administrators included. The service refuses, and a database `CHECK` constraint also blocks it on `access_requests`, `emergency_sessions` and `connector_operations`.
- **Approvers can only shorten** the requested duration.
- **ADMIN and DROP privileges** are limited to 72 hours: on request, on approval, on extension (total lifetime) and on grant modification (never permanent).
- **Break-glass** sessions last at most 8 hours, enforced by the service and by `CHECK` constraints on duration and expiry.
  - ADMIN and DROP are never available.
  - One open session per person per database.
  - The incident reference must match `INC-<digits>` and a justification of at least 20 characters is required.
  - Sessions expire automatically (job `grant_expiry`, with `emergency_expiry` as a safety net).
  - The mandatory post-incident review is done by someone other than the requester. Reviews still pending 72 hours after the session ends raise an `emergency_review_overdue` risk finding.
- **Extensions:** 1–168 hours, one pending at a time, a reason is required, and break-glass grants can't be extended.
- **Reviewers** cannot certify their own access, and a campaign's reviewer cannot be in its own scope.
- **Rejections** and review decisions to revoke or modify require a written reason.
- **Concurrency.** Decisions lock the row (`SELECT … FOR UPDATE`) and check its state, so concurrent approvals cannot both succeed; the loser receives HTTP 409 `already_decided`.

## Visibility (`GET /api/state`)
| Data | Governance admin | Database owner | Employee |
|---|---|---|---|
| Directory, teams, roles, catalogue, daily activity | all | all | all |
| Grants | all | all | grants that reach them (direct, group, role) |
| Access requests | all | own + on owned databases | own |
| Risk findings | all | about owned databases or themselves | about themselves |
| Review campaigns | all | campaigns they review | campaigns they review |
| Emergency sessions | all | own + on owned databases | own |
| Audit events (latest 2,000) | all | own actions or subject + owned databases | own actions or about themselves |
| Notifications | own + administrator broadcasts | own | own |
