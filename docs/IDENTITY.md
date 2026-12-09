# Identity, sign-in policy and approvals (Phase 12)

## Two-factor authentication (TOTP)
| Aspect | Implementation |
|---|---|
| Standard | RFC 6238 time-based one-time passwords, 6 digits, 30-second steps, via the maintained `pyotp` library. No custom cryptography. |
| Secret | 160 random bits (`pyotp.random_base32`, from `secrets`). Encrypted at rest with the platform data key (Fernet); shown once during set-up and never returned again. |
| Accepted window | The current step and one step either side (clock drift). |
| Replay | The last accepted step is stored; a code for that or an earlier step is refused. |
| Recovery codes | 10 codes of 80 random bits, stored as SHA-256 hashes, each usable once. They can be regenerated with a current code, which invalidates the old set. |
| Sign-in | After the password, a user with MFA gets a session in state `pending`. Until `POST /api/auth/mfa/verify` succeeds, only `/api/auth/me`, `/api/auth/logout` and `/api/auth/mfa*` work (`401 mfa_required`). Five wrong codes end the pending session; the password step is itself subject to lockout and IP throttling. |
| Enabling | Requires a valid code from the new authenticator. Ends the account's other sessions, which were opened without the second factor. |
| Turning off | Needs the password and a current code. Refused while the organisation requires MFA. |
| Lost device | A member administrator uses `POST /api/admin/accounts/{id}/mfa/reset` (owners only for owners; never for yourself). The member's sessions end. Audited as `MFA_RESET_BY_ADMIN`. |

Audit events: `MFA_SETUP_STARTED`, `MFA_ENABLED`, `MFA_DISABLED`, `MFA_FAILED`, `MFA_RECOVERY_CODES_REGENERATED`, `MFA_RESET_BY_ADMIN`, `LOGIN_MFA_REQUIRED`, and `LOGIN_SUCCEEDED` (which says whether the second factor was an authenticator or a recovery code).

## Organisation sign-in policy
Settings in `organizations.settings` (owners only; validated; they can only tighten platform limits):

| Setting | Effect |
|---|---|
| `require_mfa` | Members without MFA get a session in state `enroll`. Everything except MFA set-up is refused (`403 mfa_enrollment_required`) until they enrol. An owner can only turn this on after enabling MFA for their own account. |
| `password_min_length` | 12–128. Applies to activation, reset and change. |
| `ip_allowlist` | CIDR ranges (IPv4/IPv6). Sign-in from elsewhere is refused after the password check (`403 ip_not_allowed`), and existing sessions are refused on every request from elsewhere. Saving a list that excludes your own address is refused (`ip_lockout`). Client addresses come only from the trusted proxy (nginx); see SECURITY_ARCHITECTURE.md. |
| `dual_approval` | `none`, `privileged` (CREATE/ALTER/DROP/ADMIN), `production`, `production_or_privileged` or `all`. Matching requests need two different approvers; see below. |
| `auto_revoke_on_expiry` | On by default; see below. |

## Sessions, devices and history
- `GET /api/auth/sessions` lists the caller's active sessions: device (from the user agent), address, start, last activity and current flag. Tokens are never returned.
- `DELETE /api/auth/sessions/{id}` ends one; another user's session id answers 404.
- `GET /api/auth/login-history` returns the last 50 sign-in attempts for the account's e-mail, successful or not, with address and time.
- Settings → Sign-in security shows all three.

## Multi-approver access requests
When the organisation's `dual_approval` rule matches a request, it is stored with `approvals_required = 2`.
- The **first approval** is recorded as an `ApprovalRecord` (`Approval recorded`) and audited as `REQUEST_APPROVAL_RECORDED`. The request stays **Pending**, and data owners and administrators are notified.
- The **same person cannot approve twice**. The requester can never approve (service check and database constraint).
- The **second approval** by a different eligible approver grants access as before. A **rejection at any step** ends the request.
- The snapshot exposes `approvalsRequired` and `approvals` (who and when), and the Approvals page shows the progress.

Single, dual and emergency approval are configurable in this way. Emergency access keeps its existing model: immediate activation for on-call groups, otherwise approval, plus a mandatory post-incident review.

## Ended access is removed from the database (expiry and revocation)

Since the 9 Dec 2026 audit fix S4, the same job also handles grants **revoked** in PRIVEX: manually, by the Leaver workflow, by an access review or by a risk remediation. Before that fix, only expired grants were removed automatically. The rest of this section applies to both cases.

Before Phase 12 an expired grant changed only PRIVEX's records; the database privilege stayed until someone ran a revoke. The `expiry_revocation` background job (after `grant_expiry`, every tick, per organisation) now closes that gap.

1. It finds expired grants that a **verified** connector operation applied, with no verified revocation since.
2. On a **managed**, enabled connection it records a revoke operation, requested by `system` and approved by `policy:expiry`. This is pre-authorised because it only removes access, and it is recorded with an `ApprovalRecord`. It then executes the operation and **verifies, by reading the database's privileges back**, that the privilege is gone. Audited as `DB_AUTO_REVOKED`.
3. **On failure** (connection error, verification still finding the privilege, or a read-only or disabled connection):
   - the operation is marked `failed`, audited as `DB_AUTO_REVOKE_FAILED`;
   - a **critical notification** goes to the data owners and administrators;
   - the risk engine opens a **Critical `revocation_failed` finding** with the evidence (applying operation, failed revocation, grant state).

   The job retries after 15 minutes. The finding resolves itself once a revocation is verified. A revoke that a human has planned or approved is left to finish.
4. Owners can turn this off (`auto_revoke_on_expiry`). Expired-but-applied grants then still raise findings when revocation cannot happen.

Verified against the sample PostgreSQL target, both by tests (`test_connectors.py`) and by the deployed E2E script.

## Not implemented in Phase 12 (and why)
| Item | Status |
|---|---|
| WebAuthn / passkeys | Not implemented. Needs a WebAuthn library and browser testing with a virtual authenticator (Playwright), which needs approval to download browsers. |
| OpenID Connect and SAML 2.0 SSO | Not implemented. Must be tested against a real identity provider; the plan is a local Keycloak container, whose image download needs approval. |
| Risk-based authentication | Not implemented beyond what exists: lockout, IP throttling, IP allowlist and MFA. Signals such as new device or impossible travel need observed data first. |
| Multi-level approval chains (more than 2 approvers, named levels) | Not implemented; the model supports `approvals_required` > 2, but the policy only offers 1 or 2. |
| QR code for authenticator set-up | Not shown; the set-up key and an `otpauth://` link are provided instead. |
