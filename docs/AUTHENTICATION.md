# PRIVEX authentication

## Model
- **Directory vs accounts.** `employees` is the organisation directory (people, shared and service accounts). Only active *human* employees can have a sign-in account (`user_accounts`, one per employee).
- **No default credentials.** Accounts are created without a password. The first administrator is created with the CLI, which prompts for a password; everyone else activates their account through a one-time link.
- **Application role** (`governance_admin` or `employee`) is stored on the account and read from the server session on every request. *Database owner* is derived from `database_owners`. Nothing in a request body can change either; request schemas reject unknown fields.

## Passwords
- Argon2id (argon2-cffi defaults, RFC 9106 low-memory profile). Hashes are upgraded on sign-in if parameters change.
- Policy:
  - at least 12 characters (configurable, minimum 10) and at most 256;
  - at least 6 distinct characters;
  - not on a small list of common passwords;
  - must not contain the email name.
- Unknown and inactive accounts still perform an Argon2 computation, so response timing does not reveal whether an account exists.

## Sessions
- On sign-in the server creates a session with a random 256-bit token. Only its SHA-256 hash is stored.
- Cookie `privex_session`: `HttpOnly`, `SameSite=Lax` (or Strict), `Secure` in production, `Path=/api`.
- Idle timeout 30 minutes (sliding) and absolute lifetime 12 hours, both configurable.
- Sessions end on sign-out, "sign out everywhere", a password change (other sessions), a password reset (all), account deactivation, a role change, or the person becoming inactive in the directory.

## CSRF
- Double-submit token: sign-in also sets a readable `privex_csrf` cookie, and its hash is stored with the session.
- Every `POST`, `PUT`, `PATCH` and `DELETE` must send the value in an `X-CSRF-Token` header.
- Requests with an `Origin` header from another origin are rejected.

## Brute-force protection
| Control | Default |
|---|---|
| Per-account lockout | 5 consecutive failures → locked 15 minutes |
| Per-address throttling (database-backed, works across replicas) | 30 failed attempts in 15 minutes → HTTP 429 |
| Per-process rate limit on unauthenticated auth endpoints | 30 requests per minute per address and path |
| Authenticated write rate limit | 240 per minute per user |

Error messages are generic: wrong password and unknown email return the same response.

## Account lifecycle
| Step | How |
|---|---|
| First administrator | `uv run privex create-admin --employee-id E001` (prompts for password) or `--email/--name` to create the directory record |
| New account | Admin: `POST /api/admin/accounts {employee_id, app_role}` → one-time activation link (72 h), handed to the person out of band |
| Activation | `POST /api/auth/activate {token, new_password}` |
| Password change | `POST /api/auth/password/change` (requires current password) |
| Forgotten password | `POST /api/auth/password/forgot` (same response whether or not the account exists) → token (30 min) → `POST /api/auth/password/reset` |
| Deactivate / reactivate | `PUT /api/admin/accounts/{id}/active` (signs the user out) |
| Change role | `PUT /api/admin/accounts/{id}/role` (signs the user out; you cannot change your own role; the last active administrator cannot be demoted or deactivated) |
| Revoke sessions | `POST /api/admin/accounts/{id}/revoke-sessions` |
| Reset from the server | `uv run privex set-password <email> [--activate]` |

Tokens for activation and reset are single-use, stored as hashes, and replaced when a new one is issued.

## Email delivery — not configured
No mail provider is integrated.
- **Development and test:** reset links are printed to the server log.
- **Production:** the request is accepted and audited, but nothing is sent.

Add an SMTP or API mailer (`app/services/mailer.py`) before offering self-service resets in production. Until then, administrators use `set-password` or re-issue activation links.

## Audited events
`LOGIN_SUCCEEDED`, `LOGIN_FAILED`, `LOGIN_THROTTLED`, `ACCOUNT_LOCKED`, `LOGOUT`, `SESSIONS_REVOKED`, `PASSWORD_CHANGED`, `PASSWORD_CHANGE_FAILED`, `PASSWORD_RESET_REQUESTED`, `PASSWORD_RESET_COMPLETED`, `PASSWORD_SET_CLI`, `ACCOUNT_CREATED`, `ACCOUNT_ACTIVATED`, `ACCOUNT_DEACTIVATED`, `ACTIVATION_REISSUED`, `ROLE_CHANGED`.

Passwords and tokens are never written to the audit log or application logs.
