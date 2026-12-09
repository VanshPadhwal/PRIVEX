# Installation and deployment

This guide covers running PRIVEX as a service with Docker Compose. For a development setup (backend and Vite on the host), see [DEVELOPMENT.md](DEVELOPMENT.md).

> **Read this first.** PRIVEX has been built and tested as a full-stack application, but it has **not** had an independent security review, penetration test or load test. Passing its automated tests does not make it production-secure. Before trusting it with real access decisions, close the items in "Before production" below.

## Components

```
browser ──HTTPS──▶ TLS proxy (yours) ──▶ web (nginx :8080) ──/api──▶ api (FastAPI/uvicorn :8000) ──▶ db (PostgreSQL 16)
                                         serves the built SPA                │ background jobs (in-process)
                                                                             └──▶ governed databases (connectors, optional)
```

| Service | Image | Purpose |
|---|---|---|
| `db` | `postgres:16-alpine` | PRIVEX's own metadata database (volume `pgdata`) |
| `api` | `backend/Dockerfile` | REST API. Runs `alembic upgrade head` on start, then uvicorn as a non-root user. Also runs the scheduled jobs (expiry, SLA, review deadlines, risk re-assessment, housekeeping). |
| `web` | `deploy/web.Dockerfile` | nginx serving the SPA and proxying `/api` on the same origin, with security headers and a 1 MB body limit |
| `target-pg` | optional, profile `connectors` | Sample governed database for trying the connector; not for production |

## Install

Requirements: Docker Engine 24+ with Compose v2, about 2 GB RAM, and a TLS-terminating reverse proxy or load balancer for anything beyond localhost.

1. **Configuration.**
   ```sh
   cp .env.example .env
   ```
   Replace every `change-me` value:
   ```sh
   python -c "import secrets; print(secrets.token_urlsafe(32))"                                   # passwords
   python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"     # PRIVEX_DATA_ENCRYPTION_KEY
   ```
   - For production set `PRIVEX_ENV=production`, `PRIVEX_DEMO_MODE=false` and `PRIVEX_COOKIE_SECURE=true`.
   - Set `PRIVEX_APP_DB_PASSWORD` (at least 16 characters). Compose builds both in-network URLs itself:
     - **migrations** run as `POSTGRES_USER` (`PRIVEX_MIGRATION_DATABASE_URL`);
     - **the API** runs as the least-privileged role `privex_app` (`PRIVEX_DATABASE_URL`). That role is not a superuser and owns nothing; it can SELECT and INSERT on `audit_events` but cannot UPDATE, DELETE or TRUNCATE it.
   - On every start the API container runs `alembic upgrade head`, then `privex grant-app-role` to create or refresh that role, then uvicorn. The start-up log says `runtime database role is least-privileged`; if it warns instead, the API is running as a privileged role.
   - In production the API refuses to start without a separate migration role.
2. **Start.**
   ```sh
   docker compose up -d --build
   docker compose ps          # db and api become healthy; web is running
   curl -s http://127.0.0.1:8080/api/health/ready
   ```
   To include the sample governed database for the connector demo, add `--profile connectors`. Then set its connector password once, as described in [DATABASE_ADAPTERS.md](DATABASE_ADAPTERS.md#trying-it-locally). From inside Compose the connector host is `target-pg`, port `5432`.
3. **First organisation and owner.** There is no default account and no default password. Create a workspace and its owner:
   ```sh
   docker compose exec api privex create-org --name "Acme Bank" --slug acme-bank --owner-email admin@example.org --owner-name "Ada Admin" --plan business
   ```
   The command prompts for the owner's password. Use `--activation-link` to print a one-time activation link instead, or `--password-stdin` for automation. Sign in at the web address, then invite members under **Settings → Members**. Each invitation returns a one-time activation link that you pass on through a trusted channel. Repeat `create-org` for each customer; operator commands are listed in [TENANCY.md](TENANCY.md#operator-commands).

   Self-service sign-up (`/register`) is **off in production** unless `PRIVEX_PUBLIC_REGISTRATION=true`. Without an e-mail provider it cannot verify that registrants own their address.
4. **Organisation data.** In each workspace, administrators register departments and governed databases (`POST /api/org/departments`, `POST /api/org/databases`), add people through **People & Teams → Joiner**, and connect governed PostgreSQL databases under **DB Connectors**.

   The fictional demo organisation (`privex seed-demo`) works only with `PRIVEX_DEMO_MODE=true` outside production. It refuses to load into a non-empty database.

## Configuration reference (`PRIVEX_*`)

| Variable | Default | Notes |
|---|---|---|
| `PRIVEX_ENV` | `development` | `production` turns on validation: placeholder secrets, insecure cookies, demo mode and `*` CORS are refused at start-up. It also enables HSTS and turns off `/api/docs`. |
| `PRIVEX_DATABASE_URL` | — | Runtime connection, e.g. `postgresql+psycopg://privex_app:pass@host:5432/privex`. Should be a least-privileged role. |
| `PRIVEX_MIGRATION_DATABASE_URL` | unset | Owner account for migrations and `privex grant-app-role`. **Required in production**, and must use a different role from `PRIVEX_DATABASE_URL`. |
| `PRIVEX_APP_DB_PASSWORD` (Compose only) | — | Password of `privex_app`, used to build the runtime URL |
| `PRIVEX_DATA_ENCRYPTION_KEY` | — | Fernet key(s), comma-separated. The first one encrypts; all of them decrypt (rotation). |
| `PRIVEX_COOKIE_SECURE` / `PRIVEX_COOKIE_SAMESITE` | `true` / `lax` | `strict` is also accepted |
| `PRIVEX_SESSION_IDLE_MINUTES` / `PRIVEX_SESSION_ABSOLUTE_HOURS` | 30 / 12 | |
| `PRIVEX_LOGIN_MAX_FAILURES` / `PRIVEX_LOGIN_LOCKOUT_MINUTES` | 5 / 15 | Per-account lockout |
| `PRIVEX_LOGIN_IP_MAX_ATTEMPTS` / `PRIVEX_LOGIN_IP_WINDOW_MINUTES` | 30 / 15 | Per-IP throttling, stored in the database |
| `PRIVEX_PASSWORD_MIN_LENGTH` | 12 | Common and email-derived passwords are refused |
| `PRIVEX_RESET_TOKEN_MINUTES` / `PRIVEX_ACTIVATION_TOKEN_HOURS` | 30 / 72 | |
| `PRIVEX_CORS_ORIGINS` | empty | Only if the SPA is on another origin. Never `*`. |
| `PRIVEX_DEMO_MODE` | `false` | Demo clock and demo seed. Never in production. |
| `PRIVEX_CONNECTOR_PRIVATE_NETWORKS` | empty | Private networks (CIDR, comma-separated) where customers' databases may be. Organisations can approve private destinations only inside them; empty means no private destinations at all. Every destination, public or private, also needs an organisation owner's approval. |
| `PRIVEX_INFRASTRUCTURE_NETWORKS` | empty | PRIVEX's own networks, refused as connector destinations whatever is approved. For Docker Compose: `172.28.0.0/24`. PRIVEX's own database endpoints are always refused. |
| `PRIVEX_CONNECTOR_ALLOW_LOOPBACK_FOR_TESTS` | `false` | Development/test only: lets loopback count as a private network for the sample targets. Production refuses to start with it. |
| `PRIVEX_PUBLIC_REGISTRATION` | unset (on outside production, off in production) | Self-service workspace registration at `/register` |
| `PRIVEX_JOBS_ENABLED` / `PRIVEX_JOB_INTERVAL_SECONDS` | `true` / 30 | Several API replicas are safe: each job takes a PostgreSQL advisory lock |
| `PRIVEX_LOG_LEVEL` / `PRIVEX_LOG_JSON` | `INFO` / `true` | JSON logs with request ids; secrets and tokens are redacted |
| `FORWARDED_ALLOW_IPS` (api container) | `127.0.0.1` | Proxies whose `X-Forwarded-*` headers are trusted. Compose sets it to nginx's fixed address `172.28.0.10`. |

## TLS and proxies
- Session cookies are `Secure` in production and are not sent over plain HTTP. Put PRIVEX behind HTTPS.
- nginx **overwrites** `X-Forwarded-For` with the address it sees, and the API trusts forwarding headers only from nginx. The client address drives login throttling and the audit trail, so it cannot be spoofed through nginx.
- If your own load balancer sits in front of nginx, configure nginx `real_ip` (`set_real_ip_from <lb-subnet>; real_ip_header X-Forwarded-For;`) so `$remote_addr` is the real client. Do not simply append forwarding headers.
- Ports are bound to `127.0.0.1` in `docker-compose.yml`. Expose only the TLS proxy. Port 8000 (API) and 5432 (database) should not be reachable from other machines.
- If you change the Compose network subnet `172.28.0.0/24` (for example because it clashes), update nginx's address and `FORWARDED_ALLOW_IPS` to match.
- nginx forwards the browser's full `Host` header, port included (`$http_host`). The API compares it with the `Origin` of every write, so stripping the port would make all browser writes fail with `bad_origin` on non-default ports.
- Errors nginx produces itself (body over 1 MB, API unreachable) are returned as JSON with the same security headers; API errors pass through unchanged. While the database is down, the API answers `503 database_unavailable` with `Retry-After` within about 8 seconds instead of hanging, and recovers on its own.

## Operations
- **Health.** `GET /api/health/live` checks the process. `GET /api/health/ready` checks that the database is reachable and migrations are current; it returns 503 otherwise. Compose health checks use `ready`.
- **Logs.** Structured JSON on stdout (`docker compose logs api`). Every response carries `X-Request-ID`; the same id appears in the log line.
- **Upgrades.** Take a backup ([BACKUP_RECOVERY.md](BACKUP_RECOVERY.md)), pull, then run `docker compose up -d --build`. Migrations run automatically on API start. A downgrade migration that would lose data refuses to run.
- **Audit chain.** `docker compose exec api privex verify-audit`, or Settings → *Verify audit hash chain*. Export the head hash regularly.
- **Jobs.** `docker compose exec api privex run-jobs` runs every job once. Recent runs are listed by `GET /api/system/jobs` (admin).
- **Key rotation.** Generate a new Fernet key and set `PRIVEX_DATA_ENCRYPTION_KEY=<new>,<old>`. Re-save each connector's secret (Connectors → *Rotate secret*), then remove the old key.

## Before production
These are not done in this repository and are needed for a real deployment:
- [ ] Independent security review and penetration test
- [ ] Turn on `require_mfa` for each organisation (TOTP is built in; see [IDENTITY.md](IDENTITY.md)). SSO via OIDC/SAML is not implemented yet.
- [ ] An email provider for password-reset mail. Without one, the console mailer sends nothing in production; administrators issue activation links instead.
- [ ] TLS everywhere, including `sslmode=verify-full` for connectors and for the PRIVEX database if it is remote
- [ ] Off-host backups, restore drills and external head-hash anchoring ([BACKUP_RECOVERY.md](BACKUP_RECOVERY.md))
- [ ] Monitoring and alerting on `/api/health/ready`, error rates, failed jobs and `DB_OPERATION_FAILED` / `partially applied` audit events
- [ ] Rate limits are per process (in memory) for API writes; the sign-in throttle is in the database. With several replicas, add a shared limiter (for example at the proxy).
- [ ] Load testing at your organisation's size
- [ ] Review of the dependency advisories noted in [TESTING.md](TESTING.md#dependency-audit)
- [ ] Restrict which hosts can reach PostgreSQL (`pg_hba.conf` / network policy), and consider a separate login for backups
