# Report 9: Prioritised improvement plan

Nothing here has been implemented. Each item waits for approval.

## P0: critical security or data integrity
| # | Item | Why | Effort |
|---|---|---|---|
| P0-1 | **SSRF guard for connector targets** (SECURITY S1). Deny loopback, link-local, private and Compose-internal addresses by default; operator allowlist; re-check resolved IPs; per-tenant test rate limit; generic network errors. Add tests. | Any self-registered tenant can make the server connect to internal services, including PRIVEX's own database | S–M |
| P0-2 | **Scope `GET /api/system/jobs` to the tenant or to operators** (S3). Add `org_id` to `job_runs` with RLS, or restrict to an operator role. Add a test. | Cross-tenant information leak | S |
| P0-3 | **Revoke in the database when access is revoked in PRIVEX** (S4). Extend automatic revocation to `revoked` grants on managed connections (Leaver, manual revoke, remediation), with the same incident path. Add tests. | Terminated people keep real database access | M |
| P0-4 | **Decide the fate of the uncommitted Phase 13 tree.** Finish and verify it as planned (one engine at a time, full suite), or park it on a branch. Fix the ruff finding. | `main`'s working tree is not in a releasable state | — |

## P1: essential product functionality
| # | Item |
|---|---|
| P1-1 | **Fix the dashboard header** to show the signed-in organisation's name, not the demo company. |
| P1-2 | **Inventory UI and population:**<br>• register databases;<br>• create departments;<br>• add schemas, tables and columns manually or by **saving discovery results**.<br>Without this, new workspaces can only request database-wide access. |
| P1-3 | **E-mail delivery** (SMTP/provider) for password reset, invitations and alerts; stop printing links even in development logs, or keep it strictly development-only. |
| P1-4 | **React Router 7 upgrade** to clear the high ReDoS and the open-redirect advisories (S2). |
| P1-5 | **Audit Trail UI on the paged `GET /api/audit`** (no 2,000-event cap). |
| P1-6 | **Complete Phase 13 connectors** with real-container verification (MySQL → SQL Server → Oracle → MongoDB). |

## P2: important enterprise capabilities
- Notifications: outbox, signed webhooks, Slack/Teams, retries (Phase 18).
- Policy engine with versioned policies and explanations (Phase 15).
- Incidents and real activity collection for usage-based risk rules (Phase 16).
- SSO (OIDC/SAML), passkeys, and MFA enrolment bound to activation (Phase 12 leftovers, S8).
- Shared rate limiter, metrics and tracing, load tests, SLOs (Phase 21).
- Audit retention enforcement with archival, and external anchoring of chain heads (S10).
- Composite tenant foreign keys (S7); indexes for the 25 unindexed FK columns.
- CI pipeline, staging profile, automated backups with off-host copies (Phase 23).
- Browser E2E, accessibility and cross-browser tests (Phase 24).
- Billing with a sandbox payment provider (Phase 22).

## P3: enhancements and polish
- Remove the legacy offline action layer and runtime mock imports (move `verify.ts` onto server-shaped fixtures).
- Use the server recommendations endpoint in the UI (single implementation).
- Accessible names for policy checkboxes.
- Native PDF reports.
- Dashboard filters and trends.
- QR code for authenticator set-up.
- Operator web console.
- Restrict the public readiness response.

## Status after the P0 fixes (9 Dec 2026)
| Item | Status |
|---|---|
| P0-1 SSRF guard | **Fixed**: `app/core/netguard.py`, `test_p0_fixes.py` |
| P0-2 Job history per organisation | **Fixed**: migration `804ffd51b569`, tests |
| P0-3 Database revocation for revoked grants | **Fixed**: `expiry_revocation` handles expired and revoked grants; real-PostgreSQL tests |
| P0-4 Uncommitted Phase 13 tree | **Parked** on branch `wip/phase13-connectors` (commit `c157fab`, unverified WIP). `main` no longer contains it. |
