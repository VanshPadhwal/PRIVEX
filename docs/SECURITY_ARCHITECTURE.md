# PRIVEX security architecture

PRIVEX is a governance tool, so its own controls must be stronger than what it governs. This document records what is implemented, how it is verified, and what is **not** guaranteed.

> **Status:** these controls are implemented and covered by automated tests. That does **not** make PRIVEX production-secure. A production deployment still needs an independent security review, a penetration test, hardened infrastructure (TLS, secrets management, network policy, backups) and operational monitoring.

## Trust boundaries
1. **Browser → API.** Every request is authenticated by a server-side session; writes also need a CSRF token. The browser never makes authorisation decisions.
2. **API → PRIVEX database.** Parameterised SQLAlchemy queries only. Constraints and triggers enforce invariants even if application code is wrong.
3. **API → governed databases.** Covered by Phase 7: separate connector accounts, encrypted secrets, and an approval step before execution.

## Controls by threat
| Threat | Control | Verified by |
|---|---|---|
| Broken access control / privilege escalation | Server-side `Principal` from the session; per-operation checks in services; admin-only guards; no persona switching | `test_governance.py`, `test_auth.py`, `test_authz_rules.py` |
| Self-approval | Service checks plus database `CHECK` constraints (requests, emergency reviews, connector operations) | `test_no_self_approval_*`, constraint tests |
| Insecure direct object references | Every lookup by id is checked against the caller (notifications, findings, grants, requests); hidden objects return 404 | `test_notifications_are_private`, `test_risk_actions_are_admin_only_and_findings_scoped` |
| Mass assignment | Pydantic request models with `extra="forbid"`; ids, status, actor and role are never read from bodies | `test_submit_request_rules`, `test_employee_cannot_use_admin_endpoints_or_escalate` |
| SQL injection | ORM / bound parameters only; identifier fields validated against `^[A-Za-z_][A-Za-z0-9_$]*$` and the catalogue | `test_submit_request_rules` |
| XSS | API returns JSON only with `Content-Security-Policy: default-src 'none'`; the SPA renders text through React (no `innerHTML`) | header tests; earlier frontend XSS probes |
| CSRF | Double-submit token plus `Origin` check on all unsafe methods; `SameSite` cookies | `test_csrf_required_for_writes` |
| Brute force / credential stuffing | Account lockout, database-backed per-address throttling, rate limits, generic errors, Argon2id | `test_lockout_*`, `test_ip_throttling`, `test_rate_limit_on_auth_endpoints` |
| Session theft | `HttpOnly` / `Secure` / `SameSite` cookie; only token hashes stored; idle and absolute timeouts; revocation on password, role or status changes | `test_session_*`, `test_deactivation_revokes_sessions` |
| Sensitive data exposure | No secrets in logs (redaction) or audit (filter); generic 500s; docs disabled in production; connector secrets encrypted (Phase 7) | `test_auth_events_form_a_valid_chain` |
| Race conditions on decisions | `SELECT … FOR UPDATE` plus state check; losers get 409 | `test_concurrent_approvals_only_one_wins` |
| Weak secrets / misconfiguration | Production start-up refuses placeholder or short keys, insecure cookies, demo mode, or a wildcard CORS origin | `test_production_config_rejects_unsafe_values` |
| Rate-limit abuse | Per-process limiter on auth endpoints and authenticated writes | `test_rate_limit_on_auth_endpoints` |
| Misconfigured CORS | Off by default (same-origin via nginx); explicit allow-list only, credentials only for listed origins | config validation |
| Insecure file uploads | Not applicable: PRIVEX accepts no file uploads (`client_max_body_size 1m` at nginx) | — |

## Audit log integrity
- Append-only by design. A database trigger rejects `UPDATE`, `DELETE` and `TRUNCATE` on `audit_events`.
- Each event stores `prev_hash` and `hash = SHA-256(canonical event ‖ prev_hash)`. Appends are serialised by an advisory lock, so the chain cannot fork.
- `GET /api/audit/verify` (admin) and `uv run privex verify-audit` recompute the whole chain. They report the first broken sequence number and the reason: content mismatch, broken link or gap.
- **Limits — please read.**
  - Hash chaining provides **tamper evidence, not tamper prevention**.
  - A privileged database user can disable the trigger. `test_chain_detects_tampering_by_privileged_db_user` shows that editing or deleting an event is then *detected*.
  - However, someone with full database control could rewrite the **entire** chain and recompute every hash, and verification would pass.
  - To detect that, export the head hash (`headHash` from the verify endpoint) regularly to a system the database administrators cannot alter, such as WORM storage, a separate log service or a signed ticket, and compare it later.
  - Run the application with a database role that lacks `ALTER TABLE` and trigger rights on `audit_events`; the Docker setup uses the database owner for simplicity and is **not** hardened in this respect.

## Risk engine honesty
- Usage telemetry in the demo (last login, off-hours sessions, rows read, last-used dates, daily activity) is **seeded synthetic data**, stored with `source='demo'`.
- Findings and recommendations that depend on it are deterministic rule outputs over that data, not observed behaviour. Recommendations carry `simulated: true` unless based purely on the access graph.

## Known gaps (not implemented)
- No email delivery (password reset links are printed only in development).
- No multi-factor authentication or SSO/OIDC integration.
- Rate limiting is per process; multi-replica deployments should also rate-limit at the proxy.
- No external anchoring of the audit head hash (documented procedure only).
- No database-role hardening for the application user (see above).
