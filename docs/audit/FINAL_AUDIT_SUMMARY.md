# Report 10: Final audit summary and scorecard

Audit date: 9 December 2026. Audit only: no code, data, migrations or deployment configuration were changed.

## Baseline
- `main` at `fc4f4b7` (Phase 12), with nothing newer committed.
- **Uncommitted, unverified Phase 13 work** is in the working tree: 23 modified, 16 untracked files.
- The Docker engine was **not running**, so the deployment could not be re-verified. It was last verified on 1 Dec.

## Feature scorecard
From [COMPLETE_FEATURE_INVENTORY.md](COMPLETE_FEATURE_INVENTORY.md). Each status there has evidence and file references.

| Status | Count | Meaning |
|---|---|---|
| REAL | **62** | Implemented and verified by automated tests or recorded checks (1 Dec) |
| PARTIAL | **10** | Works, missing part of the capability |
| SIMULATED | **3** | Demo data or behaviour (activity charts, usage-based risk inputs, demo clock) |
| BROKEN | **2** | Dashboard header shows the demo organisation's name in every workspace; job history leaks across tenants |
| PLANNED | **19** | Documented, not implemented |
| UNVERIFIED | **9** | Code exists but is not verified: uncommitted Phase 13 connectors and framework, the engine UI, and the deployment's current state |
| **Total identified** | **105** | |

REAL is based on the last recorded runs: backend 129/129 and deployed E2E 64/64 on 1 Dec. During this audit, only the frontend checks (100/100), typecheck, lint and the dependency scans were re-run. Re-running the backend suite needs disposable test databases, which needs your approval.

## Most important findings
| Priority | Finding |
|---|---|
| **High** | SSRF: tenant administrators can point connectors at any internal host and port, including PRIVEX's own database (S1) |
| **High** (client) | New React Router advisory GHSA-x8j4-g9rr-8j87 (ReDoS); upgrade needed (S2) |
| **Medium** | `GET /api/system/jobs` exposes all tenants' job runs (S3) |
| **Medium** | Grants revoked in PRIVEX (Leaver, manual) are not revoked in the database; only expired grants are (S4) |
| **Medium** | No e-mail provider: password reset unavailable in production (S6) |
| **Medium** | Dashboard shows "Veridian Finserv" for every organisation (UI bug) |
| **Medium** | New workspaces cannot add schemas or tables to their inventory, so they can only request database-wide access |
| Medium | Audit retention not enforced; tenant foreign keys not composite; per-process rate limits |
| Low | 25 unindexed foreign-key columns; audit UI capped at 2,000 events; public schema revision; legacy mock/offline code still imported |

## What genuinely works (verified)
- **Multi-tenancy:** enforced by PostgreSQL RLS.
- **Identity:** registration, invitations, six roles plus custom roles, TOTP MFA with recovery codes, organisation sign-in policy, sessions and devices.
- **Access workflow:** request → approval (single or dual, no self-approval) → grant → real PostgreSQL privilege change (plan → approve → execute → verify) → automatic database revocation on expiry, with an incident on failure.
- **Governance features:** break-glass access with review, access reviews, risk rules with remediation.
- **Audit and operations:** per-tenant hash-chained audit with tamper detection, and backup/restore.

## What does not exist yet
- Database connectors other than PostgreSQL (uncommitted and unverified).
- A policy engine.
- Incidents.
- Notifications beyond in-app.
- Billing.
- SSO and passkeys.
- CI/CD, monitoring and load testing.
- Browser E2E tests.
- Compliance evidence.
- An independent security review.

## Next step
Waiting for your approval before any fix or new feature. The proposed order is in [IMPROVEMENT_ROADMAP.md](IMPROVEMENT_ROADMAP.md):
- **P0:** SSRF guard, job-history scoping, database revocation for revoked grants, and resolving the uncommitted Phase 13 tree.
- **P1:** dashboard header, inventory UI, e-mail, React Router upgrade, paged audit UI, finishing the connectors.

## Reports
1. [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md)
2. [COMPLETE_FEATURE_INVENTORY.md](COMPLETE_FEATURE_INVENTORY.md)
3. [FRONTEND_AUDIT.md](FRONTEND_AUDIT.md)
4. [BACKEND_API_AUDIT.md](BACKEND_API_AUDIT.md)
5. [DATABASE_AUDIT.md](DATABASE_AUDIT.md)
6. [SECURITY_AUDIT.md](SECURITY_AUDIT.md)
7. [TESTING_AUDIT.md](TESTING_AUDIT.md)
8. [COMMERCIAL_READINESS.md](COMMERCIAL_READINESS.md)
9. [IMPROVEMENT_ROADMAP.md](IMPROVEMENT_ROADMAP.md)
10. FINAL_AUDIT_SUMMARY.md (this file)
