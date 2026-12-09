# Report 7: Testing audit

## What was run during this audit (9 Dec)
| Check | Result | Notes |
|---|---|---|
| `npm run typecheck` | Clean | Includes uncommitted Phase 13 UI |
| `npm run lint` (ESLint) | Clean | |
| `npm run verify` | **100 passed, 0 failed** | Headless logic checks, no database |
| `ruff check` (backend) | **1 error** | S608 false positive in uncommitted `adapters/mssql.py:147` |
| `pytest --collect-only` | **156 tests collected** | 129 committed + 27 in uncommitted files |
| Backend test execution | **Not run** | The suite creates disposable PostgreSQL databases on the development server, which needs your approval per the audit rules. The Docker engine was also stopped. |
| Deployed E2E | **Not run** | Deployment unreachable (Docker engine stopped) |

## Most recent recorded results (not re-run here)
| Suite | Result | Date / commit |
|---|---|---|
| Backend pytest | **129 passed, 0 failed, 0 skipped** | 1 Dec, `fc4f4b7` |
| Frontend verify | 100 passed | 1 Dec |
| Deployed E2E (`scripts/e2e_deployed.py`) | **64 passed, 0 failed** | 1 Dec |
| Live Phase 12 checks (scratch script) | 20 passed | 1 Dec |
| Uncommitted Phase 13 framework tests | 8 passed, 1 failed (missing fixture, since fixed; not re-run) | 1 Dec |
| Uncommitted MySQL tests | 8 passed, 5 failed (API pattern and test bugs, since fixed; confirming re-run did not complete) | 1 Dec |
| Uncommitted SQL Server tests | Never executed | — |

## Test inventory (156 collected)
| Module | Tests | Type | Committed |
|---|---|---|---|
| test_auth | 20 | API integration (real PostgreSQL) | yes |
| test_identity | 10 | API integration: MFA, sessions, policy, dual approval | yes |
| test_governance | 16 | API/service integration | yes |
| test_tenancy | 16 | Adversarial isolation (API + raw SQL as the RLS role) | yes |
| test_risk_audit | 11 | Rules (parity), audit chain, tampering | yes |
| test_emergency_jobs | 12 | Break-glass, jobs | yes (1 uncommitted edit) |
| test_connectors | 13 | **Real PostgreSQL target** connector, expiry revocation | yes |
| test_foundation | 10 | Health, migrations, headers, config | yes |
| test_security | 7 | Body limit, 500s, outage, replay, IDOR, CSRF, production headers | yes |
| test_authz_rules | 5 | Pure rule unit tests | yes |
| test_seed | 5 | Demo seed | yes |
| test_db_role | 2 | Runtime role cannot tamper with the audit trail | yes |
| test_adapter_designs | 2 | Capability matrix honesty | yes (uncommitted edit) |
| test_connector_framework | 9 | Compensation, sanitising, rotation, health, MongoDB opt-in | **no** |
| test_connector_mysql | 10 | Real MySQL 8.4 target | **no** |
| test_connector_mssql | 8 | Real SQL Server target | **no** |

By category, counting committed tests only (129):
- **Integration against real PostgreSQL:** about 122. Everything except test_authz_rules (5) and test_adapter_designs (2).
- **Security-focused:** test_security 7 + test_tenancy 16 + test_db_role 2 + test_identity 10 = 35, plus security assertions inside other modules.
- **Database connector tests:** 13 (PostgreSQL).
- **Browser E2E:** 0. The deployed E2E is an HTTP-level script, not a browser test.

### Tests that only exercise mocked or simulated behaviour
- **Fault injection.** Failure-path connector tests monkeypatch the adapter's statement runner to simulate a lost connection. This is deliberate: success paths and verification still hit the real database.
- **Demo data.** `test_seed` and the risk-rule parity tests use the demo seed and its synthetic usage telemetry.
- **Simulated time.** The demo-clock tests exercise simulated time.

## Coverage gaps (important untested areas)
| Gap | Why it matters |
|---|---|
| No browser E2E (Playwright), accessibility or cross-browser tests | UI regressions such as the hard-coded organisation name are not caught |
| No frontend component tests | Only logic checks exist |
| No load or stress tests | No performance evidence |
| SSRF on connector targets | Not tested, and not prevented (SECURITY_AUDIT S1) |
| `GET /api/system/jobs` tenant scoping | Not tested; leaks across tenants |
| Database revocation for revoked (non-expired) grants | Behaviour missing; no test |
| Notification delivery, billing, SSO | Not implemented |
| Backup and restore | Tested manually (1 Dec); not automated |
| Concurrency of multi-approver decisions | Row lock exists. A single-approver race test exists; there is none for dual approval. |
| Phase 13 engines | SQL Server never run; Oracle and MongoDB have no tests |

No test is known to be weakened or skipped silently. Connector integration modules skip with a stated reason when their container is absent; acceptance runs must show them executed.
