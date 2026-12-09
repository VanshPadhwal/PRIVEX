# Design: strict connector destination approval

Status: **implemented, not committed or deployed**.

Decisions taken (all as recommended):
- **Approver:** an owner who is not the requester.
- **Audit volume:** every connection attempt is recorded (health checks exist only on the Phase 13 branch).
- **Developer loopback:** a test-only switch, refused in production.
- **TLS proof:** a TLS sample target with a local CA.

Differences from the proposal, both stricter:
- **Revocation evidence.** It is stored separately (`revoked_by`, `revoked_at`), so the approval evidence (`decided_by`) is never overwritten. Any owner may revoke, including the requester, because revocation only reduces access.
- **The request API** also refuses hard-blocked IPs and invalid host names immediately.

It builds on the uncommitted P0 SSRF guard (`app/core/netguard.py`), replacing "public allowed, private by operator allowlist" with "every destination needs an explicit, organisation-scoped approval".

## 1. Decision rules (evaluated on every connection attempt)
Inputs:
- the organisation (from the session or job tenant context);
- the engine of the governed database (`PostgreSQL`, …);
- the connection's host (hostname or IP literal) and port.

1. **Normalise the host:** lower case, strip a trailing dot, IDNA-encode, and detect IP literals, including IPv4-mapped IPv6.
2. **Resolve:** all A and AAAA answers, fresh every time, never cached across attempts.
3. **Hard block.** Applies to the literal and to every resolved address, and **no tenant approval can override it**:
   - loopback, link-local (including `169.254.169.254`), unspecified, multicast, broadcast and reserved addresses;
   - known metadata endpoints that are not link-local: `fd00:ec2::254`, `100.100.100.200`, `168.63.129.16`;
   - PRIVEX infrastructure:
     - the PRIVEX database endpoints (automatic, as in P0);
     - networks declared by the operator in `PRIVEX_INFRASTRUCTURE_NETWORKS`, e.g. the Compose network of `db`, `api` and `web`.
4. **Mixed DNS answers:**
   - if a hostname resolves to both public and private addresses, refuse (`destination_mixed_dns`);
   - if the answers differ from the approved kind, refuse: a hostname approved as public now resolving privately, or the reverse.
5. **Approval match.** A destination is usable only if an **approved** entry exists for the same organisation, engine and port:

   | Approval kind | Matches when | Allowed for |
   |---|---|---|
   | `hostname + port` | Normalised hostname is equal (exact, no wildcards) and the port is equal. Every resolved address passes rule 3. Private answers must also fall in an approved private CIDR or IP of the same organisation, engine and port, and in the operator ceiling (rule 6). | Public and private hostnames |
   | `ip + port` | Literal IP is equal, or a resolved address equals it; the port is equal | Public and private IPs |
   | `cidr + port` | Address inside the CIDR; the port is equal | **Private networks only**: the CIDR must lie entirely inside RFC 1918 or ULA space. It must be no broader than /16 (IPv4) or /48 (IPv6) and inside the operator ceiling. |

6. **Operator ceiling for private space.** `PRIVEX_CONNECTOR_PRIVATE_NETWORKS` replaces the P0 `PRIVEX_CONNECTOR_ALLOWED_NETWORKS`. Tenants can approve private destinations **only inside** these networks, for example the customer-peering or VPN ranges the operator exposes. This stops a tenant approving platform-internal private space. If it is empty, tenants cannot use private destinations at all.
7. **Pin and connect.** Connect to the vetted address. For PostgreSQL:
   - `hostaddr=<vetted IP>` while `host=<hostname>` stays unchanged;
   - so `sslmode=verify-full` keeps checking the server certificate against the **hostname**, and SNI uses the hostname. TLS verification is never relaxed for pinning.
   - A new DNS answer between resolution and connection cannot redirect the connection.

A pending, rejected or revoked approval never matches. Approvals belong to exactly one organisation (row-level security) and are never shared between tenants.

## 2. Data model (migration, additive)
New tenant table `connector_destinations`, with row-level security `tenant_isolation`:

| Column | Notes |
|---|---|
| `id`, `org_id` | Tenant scoped; `org_id` defaults to the tenant context |
| `engine` | `PostgreSQL`, `MySQL`, `SQL Server`, `Oracle`, `MongoDB` |
| `kind` | `hostname`, `ip`, `cidr` |
| `value` | Normalised hostname, canonical IP or canonical CIDR |
| `port` | 1–65535, always required |
| `status` | `pending`, `approved`, `rejected`, `revoked` |
| `justification` | Required, at least 20 characters |
| `requested_by`, `requested_at`, `decided_by`, `decided_at`, `decision_comment` | Approval evidence |

Constraints:
- **One active entry per target:** unique on `(org_id, engine, kind, value, port)` for statuses `pending` and `approved`.
- **CHECK `decided_by <> requested_by`** (separation of duties; see decision 1).
- **CHECK `kind = 'cidr'` only for private ranges.** Enforced in the service; also documented in the table comment.

`db_connections` is **unchanged**. The match is computed at connection time from host, port and engine, so a re-pointed connection can never inherit an old approval.

## 3. API
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/org/connector-destinations` | `connectors.manage` or `org.manage` | List with status and evidence |
| POST | `/api/org/connector-destinations` | `connectors.manage` | Request `{engine, kind, value, port, justification}`. Validates kind (CIDR private, size, ceiling) and refuses hard-blocked values immediately. |
| POST | `/api/org/connector-destinations/{id}/decision` | `org.manage` | `{approve, comment}`; never by the requester |
| PATCH | `/api/org/connector-destinations/{id}` | `connectors.manage` | Changing value, port or engine sets it back to `pending` (re-approval required) |
| POST | `/api/org/connector-destinations/{id}/revoke` | `org.manage` | Connections using it stop working immediately |

Connector endpoints keep their paths. When a destination is not usable they return HTTP 422 with:

| `error.code` | When | `details` |
|---|---|---|
| `destination_not_approved` | No approved entry matches | `{engine, host, port, resolved: [...], hint: "request approval"}`. Resolved IPs are shown only for public addresses. |
| `destination_pending` / `destination_rejected` / `destination_revoked` | The matching entry has that status | `{destination_id}` |
| `destination_blocked` | Rule 3 | `{category: loopback, metadata, link_local, multicast, unspecified, reserved, infrastructure}` |
| `destination_mixed_dns` | Rule 4 | — |
| `destination_unresolvable` | DNS failure | — |
| `destination_outside_private_ceiling` | Private address not inside the operator networks | — |
| `approval_scope_invalid` | CIDR public, too broad, or outside the ceiling | `{reason}` |

## 4. Audit (tenant's hash chain)
- `DESTINATION_REQUESTED`, `DESTINATION_APPROVED`, `DESTINATION_REJECTED`, `DESTINATION_MODIFIED`, `DESTINATION_REVOKED`, with the value, port, engine and justification or comment.
- `DB_CONNECTION_ATTEMPT` for every attempt:
  - outcome `allowed`, with the vetted IP and matching destination id;
  - or outcome `refused`, with the error code. Refusals are always recorded.
  - Covers user-initiated tests, discovery, plan, execute and verify, and job-initiated revocations.
- Periodic health checks (Phase 13 branch) record refusals and state changes only. Otherwise every healthy check would add an event. See decision 2.

## 5. Redirects
| Engine | Redirect behaviour | Control |
|---|---|---|
| PostgreSQL (implemented) | No server redirects. libpq multi-host strings are not possible: host is a single validated value. | Nothing to follow |
| MySQL (Phase 13) | No redirects | — |
| SQL Server (Phase 13) | Azure SQL "redirect" routing can send the client to another host and port | Before Phase 13 is enabled: disable redirect handling, or validate the redirected address and port against the same approval |
| Oracle (Phase 13) | Listener redirects (RAC, shared server) | Validate the peer address after the handshake, or use a direct service address; otherwise refuse |
| MongoDB (Phase 13) | Replica-set discovery and `mongodb+srv` | `directConnection=True` (already); SRV URIs refused unless every target is approved |

These requirements go into the Phase 13 checklist. Phase 13 engines stay disabled until each meets them.

## 6. Migration impact
| Area | Impact |
|---|---|
| Schema | One additive migration: table, RLS policy, indexes, constraints. No existing rows rewritten. Rollback: drop the table (approvals lost; connections then fail closed). |
| **Existing saved connections** | **Fail closed**: every connection attempt is refused with `destination_not_approved` until an owner approves its destination. To make this visible, a new idempotent background job (`destination_backfill`, per tenant) creates **pending** requests for each existing connection's (engine, host, port), requested by `system:migration` and audited. Nothing is approved automatically. |
| Expiry and revocation job | Until approval, automatic database revocations for existing connections fail. They raise the existing Critical `revocation_failed` findings and notifications, correctly showing that PRIVEX cannot currently reach the database. |
| Local deployment | The `veridian-demo` connection to `target-pg:5432` needs:<br>• the sample targets moved to a **separate Docker network** (e.g. `172.29.0.0/24`), so the PRIVEX infrastructure network can be blocked entirely;<br>• that network added to `PRIVEX_CONNECTOR_PRIVATE_NETWORKS`;<br>• an owner approval for the destination.<br>`scripts/e2e_deployed.py` gains request and approve steps. |
| Configuration | `PRIVEX_CONNECTOR_ALLOWED_NETWORKS` (P0) is replaced by `PRIVEX_CONNECTOR_PRIVATE_NETWORKS` (ceiling) and `PRIVEX_INFRASTRUCTURE_NETWORKS` (hard block). Loopback for the developer test target needs a test-only operator switch `PRIVEX_CONNECTOR_ALLOW_LOOPBACK_FOR_TESTS`. The production configuration check refuses it. See decision 3. |
| Existing tests | Connector tests target `127.0.0.1:5433`. They will:<br>• enable the test-only loopback switch;<br>• add an approval step (requester and a different approver) in their `_connect` helpers.<br>No assertion is removed or loosened. The P0 SSRF tests are kept, and their "public allowed" case changes to "public refused without approval / accepted with approval". |
| Phase 13 branch | `services/connectors.py` will conflict on rebase. Each Phase 13 adapter must implement pinning that keeps TLS hostname verification, and the redirect controls above. |
| Frontend | Settings → Organisation gets a "Connector destinations" list with request, approve, reject and revoke. Add connection shows whether the destination is approved and offers "Request approval". Error codes are shown as text. |

## 7. Tests (planned)
1. Public IP without approval → `destination_not_approved`; with approval → accepted. Same for a public hostname.
2. Wrong port, wrong engine → rejected.
3. Approval from another organisation → rejected (API and raw SQL under RLS).
4. Private destination without approval → rejected. Approved inside the ceiling → accepted. Approved outside the ceiling → `approval_scope_invalid` at request time.
5. Metadata (`169.254.169.254`, `fd00:ec2::254`, `168.63.129.16`), loopback, link-local, multicast, unspecified, reserved, PRIVEX database and infrastructure networks: always rejected, even with an approval row inserted directly.
6. DNS:
   - rebinding: public at approval time, private at connection time → rejected;
   - mixed public and private answers → rejected;
   - answers re-resolved on every attempt (resolver call counted).
7. Pinning: psycopg receives `hostaddr=<vetted IP>` with `host=<hostname>` and `sslmode` unchanged. With `verify-full`, a certificate for another name fails: a TLS test target with a self-signed certificate is needed (a small addition to the sample target; see decision 4).
8. Lifecycle:
   - request → approve (not by the requester) → modify (back to pending) → revoke (connections refused);
   - every step and every connection attempt appears in the audit chain;
   - the chain still verifies.
9. Existing connection after upgrade: refused until approved, pending request created by the backfill job, revocation failure raises the Critical finding.
10. Regression: full suite including P0, Phase 12, tenancy and PostgreSQL connector tests.

## 8. Decisions needed
1. **Who approves:** an organisation owner (`org.manage`) who is **not** the requester (recommended). What if the organisation has a single owner who is also the requester? Recommended: they cannot approve their own request; they add a second owner or administrator. The alternative is to allow sole owners to self-approve with an extra audit flag.
2. **Audit volume:** audit every connection attempt, except successful periodic health checks (recommended). The alternative is to audit literally every attempt.
3. **Developer loopback:** a test-only operator switch, refused in production (recommended), to keep the existing `127.0.0.1:5433` target. The alternative is to run all connector tests against a Docker-network target only, which is not reachable from the Windows host.
4. **TLS test target:** add a TLS-enabled sample PostgreSQL (self-signed CA generated locally) to prove hostname verification end to end (recommended). The alternative is to assert the driver parameters only.
