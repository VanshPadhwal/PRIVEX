# Report 8: Commercial readiness

Compared against the planned Phases 13–25 (`docs/EXECUTION_CHECKLIST.md`), by inspecting the code, not the plan.

## Phase-by-phase
| Phase | Already implemented (committed) | Partial / uncommitted | Missing | External dependencies |
|---|---|---|---|---|
| 13 Connectors | PostgreSQL full lifecycle; encryption; expiry revocation | Framework (compensation, health, rotation), MySQL (tests partly passing), SQL Server (untested), Oracle and MongoDB (code only); engine forms | Verified runs for 4 engines; docs; deployment | Images (MySQL, Mongo and SQL Server downloaded; Oracle interrupted); licences approved |
| 14 Privileged access | Temporary grants, expiry → database revoke (PostgreSQL), break-glass with review, dual approval | Leaver/revoke → database revoke missing; JIT is request-based only | Privileged account inventory, session tracking/monitoring, suspicious privileged activity alerts | Engine-specific activity sources |
| 15 Policy engine | Organisation settings (tighten-only), RBAC + custom roles, IP allowlist, MFA requirement, dual-approval rule | — | ABAC policy documents, versioning, simulation, conflicts, explanations, continuous re-evaluation | — |
| 16 Risk intelligence | 12 rules + revocation failure, scoring, remediation, history | Usage-based rules run on demo telemetry only | Activity collection, incidents (assignment and workflow), configurable thresholds, trends | Activity data from databases |
| 17 Dashboard / analytics | Dashboard, reports, CSV, search | Header bug; audit UI capped at 2,000 events | Filters, historical trends, posture score with published formula, operator view | — |
| 18 Notifications | In-app notifications with dedupe | — | Outbox, e-mail, webhooks (signed), Slack/Teams, retries, dead-letter, preferences | SMTP/provider credentials |
| 19 Compliance | Hash-chained audit, verification, access reviews, backup/restore | Retention stored, not enforced | Control mappings, evidence packages, anchoring, retention/archival | Independent auditor for any certification |
| 20 Security hardening | Many controls (see SECURITY_AUDIT) | — | SSRF guard, React Router upgrade, job-history scoping, container scan, SBOM, OWASP assessment write-up | Scanner tool downloads |
| 21 Scalability | Advisory-locked jobs, pool and statement timeouts, health/readiness | — | Metrics, tracing, shared rate limiter, queue, load tests, SLOs | Redis/tooling (approval) |
| 22 Billing | Plans as usage limits | — | Subscriptions, payments, invoices, trials | Payment provider sandbox account |
| 23 CI/CD | Local scripts, Docker Compose, backup script | — | CI pipeline, staging profile, deploy and rollback automation, release versioning | Push to GitHub (approval) |
| 24 QA | 129 backend + 100 frontend checks + HTTP E2E | — | Browser E2E, accessibility, component tests, coverage report, load tests | Playwright browsers (approval) |
| 25 Docs / onboarding | Extensive technical docs (README, API, tenancy, identity, deployment, testing, security) | — | Admin/employee/DBA guides, troubleshooting, onboarding flow docs, landing/pricing pages, legal drafts | Legal review |

## Technical debt
- **Legacy offline action layer.** `AppStore.createActions` and `src/data/mock` duplicate backend rules, and are still imported at runtime for the organisation name and `PRIVILEGED_TITLES`.
- **Two recommendation generators** (client and server).
- **Uncommitted Phase 13 work** mixed into `main`'s working tree.
- **25 unindexed foreign-key columns**; N+1 queries in `expired_still_applied`.
- **In-process rate limiter and job scheduler** (single-instance assumptions).
- **Snapshot API** sends the whole tenant state to administrators (fine for demo size; will not scale to large organisations).

## Operational gaps
- No monitoring, metrics or alerting beyond logs and health endpoints.
- No CI.
- No staging environment.
- Backups are manual (script), with no schedule or off-host copy.
- No external anchoring of audit heads.
- No e-mail, so password reset is unavailable in production.
- Platform administration is CLI-only.
- The deployment depends on a developer workstation's Docker Desktop. It was **stopped** at audit time.

## Readiness assessment
PRIVEX is a strong, honestly documented **governance core**:
- tenancy enforced by PostgreSQL;
- MFA;
- approvals;
- audit integrity;
- real PostgreSQL privilege changes, including automatic revocation on expiry.

It is **not commercially ready**:
- one connector engine is verified;
- one High security finding (SSRF) is open;
- notifications, billing, SSO, CI/CD and monitoring are missing;
- there is no independent security review.
