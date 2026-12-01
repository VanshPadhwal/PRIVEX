# PRIVEX commercial transformation: assessment and roadmap

Baseline: commit `1fad2a5` (verified 1 Dec 2026: backend 99 tests, frontend 95 checks, deployed E2E 62 checks).
This document is the engineering assessment (steps 1–2) and the prioritised roadmap (step 3). Each phase below is tracked with its real status; nothing is marked done until it is implemented, tested and committed.

## 1. Assessment of the baseline

| Area | What exists | Assessment |
|---|---|---|
| Architecture | React SPA → FastAPI (sync SQLAlchemy 2, psycopg 3) → PostgreSQL 16; nginx front; Docker Compose | Sound, conventional layering (routes → services → models). Services are plain functions taking a `Session`, which makes tenant scoping and testing straightforward. |
| Data model | 40 tables, global string IDs from sequences (`E001`, `REQ-1018`), append-only hash-chained `audit_events` | **Single-tenant.** No organisation concept; names and e-mails are globally unique; settings are global keys; one global audit chain. |
| Identity | Argon2id, opaque HttpOnly sessions, CSRF double-submit, lockout, activation/reset tokens | Good foundation. **Missing:** MFA, SSO (SAML/OIDC), session/device listing, login history UI, per-org auth policy. |
| Authorisation | Two application roles (`governance_admin`, `employee`) + derived data owner; server-side checks, CHECK constraints against self-approval | Correct but coarse: no DB-admin, security-officer, auditor or custom roles; one approval only. |
| Connectors | PostgreSQL: plan → approve → execute → verify → drift re-check; Fernet-encrypted secrets | Real and verified. Other engines are design-only. |
| Privileged access | Time-bound grants, break-glass with review, expiry job | **Gap:** expiry changes PRIVEX state only; the database privilege remains until someone runs a revoke operation. |
| Risk | 12 deterministic rules, reconciliation, remediation | Honest rule engine (not marketed as AI). Needs evidence fields, scoring model and more detectors. |
| Policy | Hard-coded checks (justification length, privileged duration cap) | **No configurable policy engine.** |
| Audit | Hash chain + append-only trigger + least-privileged runtime role (no UPDATE/DELETE/TRUNCATE) | Strong. Needs per-tenant chains, retention and external anchoring. |
| Notifications | In-app only; e-mail "mailer" prints to console in development | No e-mail/webhook/Slack/Teams, no retries or dead-letter. |
| Operations | Health checks, structured JSON logs, request IDs, background jobs under advisory lock, backup script with tested restore | No metrics, tracing, CI pipeline, SBOM, container scanning or load tests. |
| Tests | 99 pytest (real PostgreSQL), 95 headless frontend checks, 62-check deployed E2E script | Good integration depth. Tests run as a superuser (bypasses any RLS); no browser E2E, no load tests. |

### Principal gaps for a commercial SaaS, by severity
1. **Multi-tenancy (blocking).** Every table, unique constraint, setting, job and the audit chain assume one organisation.
2. **Expiry does not revoke in the database (security).** A permission that PRIVEX shows as expired can still be usable.
3. **Identity:** no MFA or SSO, which most B2B buyers require.
4. **Policy engine:** rules are code, not tenant configuration; no explanation records or simulation.
5. **Delivery:** no CI/CD, dependency/container scanning or SBOM.
6. **Observability and scale:** no metrics/tracing; per-process rate limiter; no load-test evidence.
7. **Connectors:** four engines are designs only.
8. **Commercial:** no plans, usage limits, billing.

## 2. Roadmap (priority order)

Order is chosen so that each phase builds on a verified foundation: tenancy first (everything else is per tenant), then identity and the expiry/revocation gap (security), then policy, notifications and delivery, then breadth (connectors, billing, analytics).

| # | Phase | Objective | Acceptance criteria | Depends on external input |
|---|---|---|---|---|
| 11 | Multi-tenancy | Organisations, tenant-scoped data enforced by PostgreSQL Row-Level Security, tenant-scoped audit chains, jobs and settings, built-in + custom roles, invitations, removal, suspension, deletion with retention, usage limits | Adversarial tests prove no cross-tenant read/write via IDs, lists, exports, audit, jobs, errors; whole test suite runs as a non-superuser role so RLS is exercised | — |
| 12 | Identity | TOTP MFA + recovery codes, org MFA policy, session/device list and revocation, login history, password policy per org; approval policies (single/dual/multi-level); WebAuthn; OIDC; SAML | MFA enforced server-side; tests for replay, recovery-code single use, policy enforcement | OIDC/SAML need an identity provider to test against (a local Keycloak container is proposed; image download needs approval) |
| 14 (moved up) | Expiry → database revocation | Expiry automatically plans and executes the pre-approved revoke on managed connections, verifies removal, raises an incident on failure | Integration test against real PostgreSQL: privilege present → expiry → privilege absent; failure path raises incident + alert | — |
| 15 | Policy engine | Versioned, validated policy documents per tenant; evaluation with explanation; simulation endpoint | Decisions recorded with policy id/version, matched conditions and outcome; tests for every rule type | — |
| 18 | Notifications | Outbox with retries, delivery status, dead-letter, dedupe; e-mail (SMTP), signed webhooks; Slack/Teams via webhooks | Retry/dead-letter tests; HMAC signature verification test | Real e-mail/Slack/Teams delivery needs credentials |
| 19 | Audit & compliance | Per-tenant export, retention, external anchoring; SOC 2 / ISO 27001 / GDPR / HIPAA / PCI control mappings (implemented / partial / missing) | Mapping documents with evidence pointers; no compliance claims | Certification needs an independent auditor |
| 23 | CI/CD & supply chain | GitHub Actions: lint, types, tests, pip-audit/npm audit, SBOM, container scan, build, migration check | Workflow file validated locally; first run happens only after the user pushes | Pushing to GitHub needs permission |
| 21 | Reliability | Metrics endpoint, tracing hooks, shared rate limiter, SLOs, load tests | Load-test report against defined targets | Redis image download needs approval |
| 13 | Connectors | MySQL, SQL Server, Oracle, MongoDB adapters to the PostgreSQL standard | Each verified against a real engine | Engine images (several GB) need approval; Oracle licence terms |
| 16, 17 | Risk & analytics | Evidence-based scoring, new detectors, dashboards from server data | Tests per detector | — |
| 20 | Security review | OWASP Top 10 / API Top 10 review of the new surface | Findings fixed or formally accepted | Independent review is external |
| 22 | Billing | Plans, usage enforcement, provider integration | Tested in the provider's sandbox | Provider account and sandbox keys |
| 24, 25 | QA & docs | Browser E2E (Playwright), guides | Suites green | Browser binaries download needs approval |

## 3. Phase status

| Phase | Status | Commit |
|---|---|---|
| 11 Multi-tenancy | Done: see [TENANCY.md](TENANCY.md) | (this commit) |
| 12 Identity (TOTP MFA, recovery codes, session/device list, login history, org sign-in policy, dual approval) and expiry → database revocation | Done: see [IDENTITY.md](IDENTITY.md). WebAuthn, OIDC and SAML are not done (they need approved downloads). | (this commit) |
| All others | Not started | — |
