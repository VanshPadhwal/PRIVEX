# PRIVEX security architecture

PRIVEX is a governance tool, so its own controls must be stronger than what it governs. This document records what is implemented, how it is verified, and what is **not** guaranteed.

> **Status:** these controls are implemented and covered by automated tests. That does **not** make PRIVEX production-secure. A production deployment still needs an independent security review, a penetration test, hardened infrastructure (TLS, secrets management, network policy, backups) and operational monitoring.

## Trust boundaries
1. **Browser → API.** Every request is authenticated by a server-side session; writes also need a CSRF token. The browser never makes authorisation decisions.
2. **API → PRIVEX database.** Parameterised SQLAlchemy queries only. Constraints and triggers enforce invariants even if application code is wrong.
3. **API → governed databases.** Least-privileged connector accounts, encrypted secrets, read-only connections by default, and plan → approve (not the planner) → confirmed execute → verify. See [DATABASE_ADAPTERS.md](DATABASE_ADAPTERS.md).
4. **Reverse proxy → API.** Only nginx may set `X-Forwarded-For`, and it overwrites the value with the real peer address. The API trusts forwarding headers from nginx's fixed address only.

## Controls by threat
| Threat | Control | Verified by |
|---|---|---|
| Broken access control / privilege escalation | Server-side `Principal` from the session; per-operation checks in services; admin-only guards; no persona switching | `test_governance.py`, `test_auth.py`, `test_authz_rules.py` |
| Self-approval | Service checks plus database `CHECK` constraints (requests, emergency reviews, connector operations) | `test_no_self_approval_*`, constraint tests |
| Insecure direct object references | Every lookup by id is checked against the caller (notifications, findings, grants, requests, extensions). Authorisation runs **before** policy checks, so other people's objects reveal nothing. Hidden objects return 404. | `test_notifications_are_private`, `test_risk_actions_are_admin_only_and_findings_scoped`, `test_employees_cannot_act_on_other_peoples_objects` |
| Mass assignment | Pydantic request models with `extra="forbid"`; ids, status, actor and role are never read from bodies | `test_submit_request_rules`, `test_employee_cannot_use_admin_endpoints_or_escalate` |
| SQL injection | ORM / bound parameters only; identifier fields validated against `^[A-Za-z_][A-Za-z0-9_$]*$` and the catalogue | `test_submit_request_rules` |
| XSS | API returns JSON only with `Content-Security-Policy: default-src 'none'`. The SPA renders text through React (no `innerHTML`) and is served with `script-src 'self'`: no inline scripts, as the theme bootstrap is a static file. Notification links are restricted to same-origin paths. | header tests; `npm run verify` path checks; earlier frontend XSS probes |
| CSRF | Double-submit token plus `Origin` check on all unsafe methods; `SameSite` cookies | `test_csrf_required_for_writes`, `test_writes_need_csrf_even_with_a_valid_session` |
| Brute force / credential stuffing | Account lockout, database-backed per-address throttling, rate limits, generic errors, Argon2id | `test_lockout_*`, `test_ip_throttling`, `test_rate_limit_on_auth_endpoints` |
| Session theft | `HttpOnly` / `Secure` / `SameSite` cookie; only token hashes stored; idle and absolute timeouts; revocation on password, role or status changes; a logged-out token cannot be replayed | `test_session_*`, `test_deactivation_revokes_sessions`, `test_session_cookie_cannot_be_replayed_after_logout` |
| Sensitive data exposure | No secrets in logs (redaction) or audit (filter). Generic 500s that still carry security headers and a request id. Docs disabled in production. Connector secrets encrypted and never returned. | `test_auth_events_form_a_valid_chain`, `test_unexpected_errors_reveal_nothing`, `test_production_hides_api_docs_and_sends_hsts`, `test_connection_secret_never_exposed` |
| Race conditions on decisions | `SELECT … FOR UPDATE` plus state check; losers get 409 | `test_concurrent_approvals_only_one_wins` |
| Weak secrets / misconfiguration | Production start-up refuses placeholder or short keys, insecure cookies, demo mode, or a wildcard CORS origin | `test_production_config_rejects_unsafe_values` |
| Rate-limit abuse | Per-process limiter on auth endpoints and authenticated writes | `test_rate_limit_on_auth_endpoints` |
| Misconfigured CORS | Off by default (same-origin via nginx); explicit allow-list only, credentials only for listed origins | config validation |
| Oversized requests / resource exhaustion | 1 MiB body limit at nginx **and** in the API (declared or streamed size); statement, connection and pool timeouts so a slow database fails fast | `test_oversized_bodies_are_rejected_before_parsing` |
| Client-IP spoofing (bypassing per-IP throttling, false audit IPs) | nginx overwrites `X-Forwarded-For`; uvicorn trusts forwarding headers only from nginx (`FORWARDED_ALLOW_IPS`) | Phase 10 review of uvicorn's address selection |
| Clickjacking / framing | `X-Frame-Options: DENY` and `frame-ancestors 'none'` on every SPA location. Earlier, nginx silently dropped server-level headers in locations with their own `add_header`; they now come from a shared snippet. | Phase 10 config review |
| Excessive database privileges for the application | Separate migration (owner) and runtime roles; the runtime role has least privilege and append-only audit access; production refuses to start without the split; start-up log reports whether the role is hardened | `test_runtime_role_cannot_rewrite_the_audit_trail`, `test_application_works_as_the_runtime_role`, `test_production_config_rejects_unsafe_values` |
| Database outage | Connect, pool and statement timeouts; `503 database_unavailable` with `Retry-After` and no driver details; readiness probe returns 503 | `test_database_outage_is_a_clear_503`, deployment outage test |
| Vulnerable dependencies | `pip-audit` and `npm audit` run in Phase 10; fixable advisories upgraded | [TESTING.md](TESTING.md#dependency-audit) |
| Insecure file uploads | Not applicable: PRIVEX accepts no file uploads | — |

## Audit log integrity
- Append-only by design. A database trigger rejects `UPDATE`, `DELETE` and `TRUNCATE` on `audit_events`.
- Each event stores `prev_hash` and `hash = SHA-256(canonical event ‖ prev_hash)`. Appends are serialised by an advisory lock, so the chain cannot fork.
- `GET /api/audit/verify` (admin) and `uv run privex verify-audit` recompute the whole chain. They report the first broken sequence number and the reason: content mismatch, broken link or gap.
- **Limits — please read.**
  - Hash chaining provides **tamper evidence, not tamper prevention**.
  - A privileged database user can disable the trigger. `test_chain_detects_tampering_by_privileged_db_user` shows that editing or deleting an event is then *detected*.
  - However, someone with full database control could rewrite the **entire** chain and recompute every hash, and verification would pass.
  - To detect that, export the head hash (`headHash` from the verify endpoint) regularly to a system the database administrators cannot alter, such as WORM storage, a separate log service or a signed ticket, and compare it later.
  - The API runs as the least-privileged role `privex_app` (Docker Compose; required in production). It is not a superuser, owns no tables, and has only SELECT and INSERT on `audit_events`. Even a compromised API process cannot update, delete, truncate or disable the trigger (`test_db_role.py`). Only the migration/owner account, and PostgreSQL superusers, can do that.

## Risk engine honesty
- Usage telemetry in the demo (last login, off-hours sessions, rows read, last-used dates, daily activity) is **seeded synthetic data**, stored with `source='demo'`.
- Findings and recommendations that depend on it are deterministic rule outputs over that data, not observed behaviour. Recommendations carry `simulated: true` unless based purely on the access graph.

## Phase 10 security review: findings and fixes
| Finding | Severity | Fix |
|---|---|---|
| nginx `add_header` in `location` blocks dropped every server-level security header (CSP, X-Frame-Options, nosniff) for the SPA | High | Shared `security-headers.conf` included in each location |
| `X-Forwarded-For` was appended by nginx and trusted from anyone (`--forwarded-allow-ips='*'`), so clients could choose their own IP for throttling and audit | High | nginx overwrites the header; only nginx's address is trusted |
| Unhandled errors bypassed the header middleware (no CSP or request id on 500s) | Low | The middleware produces the generic 500 itself |
| No request-size limit when the API port is reached directly | Medium | `BodySizeLimitMiddleware` (1 MiB) |
| Extension requests ran policy checks before ownership, revealing other people's grant type and status through 422 messages | Low | Authorisation first |
| CSP allowed `'unsafe-inline'` scripts for one inline bootstrap script | Medium | Script moved to a static file; `script-src 'self'` |
| A slow or unreachable database left requests hanging indefinitely | Medium | Connect (5 s), pool (10 s) and statement (30 s) timeouts; 30 s client timeout |
| `cryptography` 46.0.7 had published advisories | Medium | Upgraded to 50.0.2 |
| react-router-dom, vite, postcss advisories | High (dev server) / Moderate | Upgraded in range; vite 5 → 6 |
| react-router open-redirect advisory (fix needs v7) | Moderate | Accepted for now: the one dynamic navigation (notification links, which the server generates) is restricted to same-origin paths |

## Final review (deployment verification): findings and fixes
| Finding | Severity | Fix |
|---|---|---|
| The API connected to PostgreSQL as the database **superuser** (Docker image default), so a compromised API could disable the audit trigger and rewrite the chain | High | Least-privileged runtime role `privex_app` (append-only audit access, owns nothing), created and re-granted on every start; migrations use the owner via `PRIVEX_MIGRATION_DATABASE_URL`; production refuses to run without the split |
| Through nginx on a non-default port, **every browser write failed** with `bad_origin`: nginx forwarded `Host` without the port, so the Origin check never matched | High (functional) | nginx forwards `$http_host`; the end-to-end script now sends `Origin` like a browser, so this is covered |
| nginx's own 413 page was HTML without security headers | Low | JSON error locations with the shared security headers for 413 and 502–504 |
| A database outage returned a generic 500 | Low | `503 database_unavailable` with `Retry-After` |
| A connection's host could not be changed, so a moved database could never be re-pointed (no delete either) | Medium (functional) | Admin-only *Edit target*; resets the connection to untested and read-only, audited |
| The access-review page treated employee `E001` as the administrator by hard-coded ID | Medium (UI) | Uses the signed-in role; the server already enforced the real rule |
| Revoking a grant said the person would "immediately lose" access, but the database privilege stays until a connector revoke runs | Medium (misleading UI) | Text now says what really happens and where to finish the revoke |
| Print headers labelled all data "simulated academic data", and the demo clock was shown outside demo mode | Low | The server reports `demoMode`; labels and the demo clock depend on it |
| `pytest` 8.4.2 (dev only) has a published advisory | Low | See [TESTING.md](TESTING.md#dependency-audit) |

## Known gaps (not implemented)
- No email delivery (password reset links are printed only in development).
- TOTP multi-factor authentication exists (Phase 12, [IDENTITY.md](IDENTITY.md)) but is optional unless an organisation requires it. No SSO (OIDC/SAML) or passkeys.
- When an organisation requires MFA, a member's **first** enrolment happens after a password-only sign-in (trust on first use). Someone who already knows a member's password before they enrol could enrol their own authenticator. Mitigations: enrol promptly after activation; administrators can reset a second factor; enrolment is audited (`MFA_ENABLED`).

### Phase 12 security review
| Finding | Severity | Resolution |
|---|---|---|
| A known password allowed unlimited TOTP guesses by opening new pending sessions (5 guesses each), and a successful password step reset the failure counter | High (MFA bypass by brute force) | Fixed. Wrong codes count toward the account lockout shared with wrong passwords. The counter is cleared only after the second factor succeeds. A locked account cannot complete a pending sign-in. Test: `test_guessing_codes_across_new_sessions_locks_the_account`. |
| MFA-exempt paths were matched by prefix | Low | Fixed: exact paths plus the `/api/auth/mfa/` sub-tree |
| An expired grant stayed usable in the database until a human revoked it | High (gap from the baseline assessment) | Fixed: automatic revoke and verify on managed connections; critical finding and notification on failure |
| A pending (password-only) session reaching the MFA endpoints | Reviewed | `setup` and `enable` refuse when MFA is already on; `disable` and `recovery-codes` need a current code. Nothing else is reachable (`401 mfa_required`). |
| TOTP secret at rest | Reviewed | Fernet-encrypted with the platform data key; never returned after set-up; not written to audit or logs |
| Concurrent approvals of a multi-approver request | Reviewed | The request row is locked (`SELECT … FOR UPDATE`) for each decision; the same approver cannot record two approvals |
- Write rate limiting is per process; multi-replica deployments should also rate-limit at the proxy.
- React Router 6 carries a moderate open-redirect advisory fixed only in v7 (mitigated as described above).
- No independent penetration test has been performed.
- No external anchoring of the audit head hash (documented procedure only).

## Fixes from the 9 Dec 2026 audit (P0)
| Audit finding | Fix | Tests |
|---|---|---|
| S1 (High): SSRF through connector targets: **superseded by strict destination approval** (below) | `app/core/netguard.py` resolves the host and vets **every** address, applying these rules in order:<br>1. Link-local (cloud metadata), multicast, unspecified and reserved addresses, and PRIVEX's own database (including through any loopback address), are always refused.<br>2. Loopback, private and shared ranges are refused unless the operator lists the network in `PRIVEX_CONNECTOR_ALLOWED_NETWORKS`.<br>3. Public addresses are allowed.<br>Enforcement points:<br>• the check runs on create, on re-point, and **again on every use**;<br>• the vetted IP is pinned for the driver (`hostaddr`), which defeats DNS rebinding;<br>• refusals are audited (`DB_CONNECTION_TARGET_REFUSED`);<br>• test, discover and create are rate-limited per organisation (30 per 5 min). | `test_p0_fixes.py` (SSRF cases, re-check on use, pinning, rate limit) |
| S3 (Medium): job history leaked across tenants | `job_runs` gained `org_id` and Row-Level Security (migration `804ffd51b569`). The scheduler records one run per organisation inside its tenant context. `GET /api/system/jobs` filters by organisation. Rows from before the change have no organisation and are visible to no tenant. | `test_job_history_is_per_organisation`, `test_scheduler_loop_runs_and_stops` |
| S4 (Medium): grants revoked in PRIVEX stayed in the database | The automatic revocation job (`expiry_revocation`) now handles every **ended** grant: expired, or revoked manually, by the Leaver workflow, a review or a remediation. It uses the same pre-authorised operation, read-back verification, critical notification and `revocation_failed` finding. The organisation setting `auto_revoke_on_expiry` covers both. | `test_revoked_grant_is_removed_from_the_database`, `test_leaver_workflow_removes_database_access` (real PostgreSQL) |

### Strict connector destination approval (supersedes the S1 allowlist)
Every connector destination, **public or private**, needs an approval of the connection's own organisation for the same engine and port: an exact hostname, an exact IP, or a private CIDR (at most /16 or /48, inside the operator's `PRIVEX_CONNECTOR_PRIVATE_NETWORKS`).
- **Separation of duties:** an owner who is not the requester decides (`org.manage`; a database CHECK forbids self-decisions).
- **Hard blocks** apply whatever is approved: loopback, cloud metadata (including `fd00:ec2::254`, `100.100.100.200`, `168.63.129.16`), link-local, multicast, unspecified, broadcast, reserved, PRIVEX's own database and `PRIVEX_INFRASTRUCTURE_NETWORKS`.
- **Fresh DNS per attempt:** every answer is vetted; mixed public/private answers are refused; an approved public name does not cover private answers.
- **Pinned connections:** the vetted IP is used (`hostaddr`) while `host` keeps the name, so TLS `verify-full` still checks the certificate's host name. A real TLS test proves a mismatched name is rejected.
- **Upgrade path:** saved connections fail closed until approved. The `destination_backfill` job files pending requests and never approves.
- **Audit:** requests, decisions, modifications, revocations and **every connection attempt** (allowed or refused, with the reason) go into the tenant's hash chain.

Design and tests: [CONNECTOR_DESTINATION_APPROVAL_DESIGN.md](CONNECTOR_DESTINATION_APPROVAL_DESIGN.md), `tests/test_destinations.py`, `tests/test_p0_fixes.py`.

