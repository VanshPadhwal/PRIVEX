# Report 6: Security audit

What this is:
- code and configuration review;
- dependency scans (`npm audit`, `pip-audit`, run 9 Dec);
- the security tests recorded on 1 Dec.

What this is **not**: a penetration test, a certification, or a review of a running production deployment. The deployment was unreachable on 9 Dec. The structure follows OWASP ASVS 5.0 chapters where practical.

## Controls in place (with evidence)
| ASVS area | Control | Evidence |
|---|---|---|
| V6 Authentication | Argon2id; password policy (length, e-mail/name checks, organisation minimum); lockout after 5 failures, including MFA failures across sessions; per-IP throttling; identical errors for unknown accounts | test_auth, test_identity |
| V6 MFA | TOTP (RFC 6238 via pyotp); encrypted secret shown once; ±1 step window; replay blocked; hashed single-use recovery codes; pending sessions limited to exact MFA paths; organisation enforcement; admin reset | test_identity (10) |
| V7 Session | Opaque token hashed server-side; HttpOnly/SameSite cookies (Secure in production); 30 min idle / 12 h absolute; revoke-all; device list and remote end; session ended on role or MFA change | test_auth, test_identity |
| V8 Authorisation | Server-side permissions per request; roles from the database only; strict bodies (no mass assignment); no self-approval in services **and** database CHECKs; dual approval; owner protections | test_governance, test_authz_rules, test_tenancy |
| V8 Multi-tenancy | PostgreSQL RLS under a NOBYPASSRLS non-owner role; tenant context per transaction; 16 adversarial tests | test_tenancy |
| V3/V4 Web | CSRF double submit + Origin check; no CORS for foreign origins; CSP on API (`default-src 'none'`) and SPA; X-Frame-Options DENY; HSTS in production; 1 MiB body limit; no `dangerouslySetInnerHTML` | test_security, deployed checks 1 Dec |
| V1 Injection | Governed-database SQL composed with driver quoting or validated, quoted identifiers confirmed in the target catalogue; no user SQL accepted; f-string SQL limited to constant placeholders | Code review; injection tests per connector |
| V11 Cryptography | Fernet (MultiFernet) for connector and TOTP secrets; no custom crypto; key rotation command (uncommitted) | Code review |
| V16 Logging | Hash-chained, append-only per-tenant audit; runtime role cannot UPDATE/DELETE/TRUNCATE audit rows; secrets kept out of logs and audit | test_db_role, test_risk_audit |
| V13 Configuration | Production refuses placeholder secrets, demo mode, insecure cookies and a missing separate migration role; containers bind to 127.0.0.1; API runs as a non-root user | test_foundation, compose review |
| Data at rest | Connector and TOTP secrets encrypted; passwords and tokens hashed. The PRIVEX database itself is not encrypted by PRIVEX: that depends on the host or volume. | Code review |

## Findings
| ID | Severity | Finding | Recommendation |
|---|---|---|---|
| S1 | **High** | **SSRF through connector targets.** Tenant administrators choose any host and port; the API connects from inside the platform network (PRIVEX's own `db:5432`, loopback, private ranges, cloud metadata). Error messages and latency allow internal port and credential probing. Self-service registration (default on outside production) lets anyone obtain such a role. | Deny loopback, link-local, private and Compose-internal targets by default, with an operator allowlist per deployment. Resolve DNS once and re-check the resolved IP. Rate-limit tests per tenant. Make error messages generic for network failures. |
| S2 | **High** (client-side) | **New `react-router` 6.30.6 advisory GHSA-x8j4-g9rr-8j87**: polynomial ReDoS in `matchPath`/`matchRoutes`. A crafted URL can freeze the victim's browser tab. Fix requires React Router ≥ 7.18.3 (major upgrade). Also open: GHSA-7m2v-44vx-v55w (tab-character open redirect in `redirect()`, data routers, not used), GHSA-wrjc-x8rr-h8h6 (backslash open redirect, mitigated by `safeInternalPath`) and GHSA-337j-9hxr-rhxg (SSR only, not used). | Plan the React Router 7 upgrade; until then, the impact is a self-DoS of the browser tab. |
| S3 | **Medium** | **Cross-tenant information leak in `GET /api/system/jobs`** (platform `job_runs`): job counts and error text with other organisations' IDs. | Scope job runs per organisation (add `org_id` and RLS) or make the endpoint operator-only. |
| S4 | **Medium** | **Grants revoked in PRIVEX** (manual revoke, Leaver workflow) **are not removed from the database automatically**; only *expired* grants are. A terminated employee keeps database privileges until someone plans and executes revoke operations. | Extend automatic revocation to `revoked` grants on managed connections (same approval-by-policy and incident path). |
| S5 | **Medium** | **Rate limits are per process** (in-memory). With several API workers or replicas, lockout throttling and write limits multiply. Account lockout itself is in the database and holds. | Shared limiter (database- or Redis-backed) before horizontal scaling. |
| S6 | **Medium** | **No e-mail provider.** Password reset cannot work in production. In development, reset links are printed to the API log, where they are credentials in logs. | Integrate an SMTP/API mailer; never log links outside development. |
| S7 | **Medium** | **Foreign keys are not tenant-scoped** (defence in depth; see DATABASE_AUDIT). | Composite `(org_id, id)` FKs for core relations. |
| S8 | Medium | **MFA enrolment is trust-on-first-use** when an organisation requires it. Someone who has a member's password before enrolment could register their own authenticator. Documented. | Bind first enrolment to the activation link, or require admin approval of enrolment. |
| S9 | Low | **Public readiness endpoint** reveals the schema revision. | Return the revision only to operators. |
| S10 | Low | **Audit retention not enforced**, and there is no external anchoring of chain heads. Tail deletion by a database owner is undetectable without an anchor. | Scheduled anchoring of head hashes to external storage; enforce retention with archival. |
| S11 | Low | **Self-service registration has no e-mail verification.** Off in production by default. | Verification before activation. |
| S12 | Low | **Shared sequences** reveal platform-wide volume. | Accept (documented) or move to per-tenant or random ids. |
| S13 | Info | **MongoDB connector cannot be least-privileged** (`grantRole`). Design gates managed mode behind an owner opt-in. Uncommitted. | Keep the opt-in. |
| S14 | Info | **Uncommitted Phase 13 code has one ruff finding** (S608 false positive on constant placeholders, `adapters/mssql.py:147`). | Fix `noqa` placement before commit. |

No Critical findings were identified in code review. S1 is the most serious issue for a multi-tenant SaaS deployment.

## Dependency status (9 Dec)
| Ecosystem | Result |
|---|---|
| Python (`pip-audit`, all locked packages including the new drivers) | No known vulnerabilities (the local project package itself is not on PyPI, as expected) |
| npm (`npm audit`) | 2 packages flagged (`react-router`, `react-router-dom` 6.30.6): **1 high**, 3 moderate advisories (see S2). This is a regression versus the 1 Dec status (2 moderate), caused by newly published advisories. |

## Docker
- API runs as the non-root `privex` user.
- Only nginx (8080), the API (8000), the PRIVEX database (5432) and the sample targets are published, all on 127.0.0.1.
- No container image scanning or SBOM yet.
- Sample targets use generated passwords from the git-ignored `.env`.

## Resolution status (updated 9 Dec 2026, after the P0 fixes)
- **S1:** fixed.
- **S3:** fixed.
- **S4:** fixed.
- **S14:** no longer applies to `main`; the Phase 13 code is parked on branch `wip/phase13-connectors`.

See docs/SECURITY_ARCHITECTURE.md, section "Fixes from the 9 Dec 2026 audit". Everything else is unchanged: S2 (React Router upgrade), S5–S13.
