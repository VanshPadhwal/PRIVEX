-- Sample "governed" PostgreSQL database for exercising the PRIVEX connector.
-- This is NOT PRIVEX's own database. Runs once when the target-pg container is first created.
--
-- privex_connector is a least-privileged account: it can log in and hand out table privileges
-- it holds WITH GRANT OPTION; it is not a superuser, does not own the data, cannot create roles
-- or databases, and cannot read pg_authid. Its password is set by the operator after start-up:
--   docker compose exec target-pg psql -U target_admin -d analytics -c "ALTER ROLE privex_connector PASSWORD '...'"

CREATE SCHEMA marts;
CREATE SCHEMA staging;

CREATE TABLE marts.fct_transactions (id bigint PRIMARY KEY, amount numeric(12,2), booked_at timestamptz);
CREATE TABLE marts.dim_customers (id bigint PRIMARY KEY, segment text);
CREATE TABLE marts.revenue_daily (day date PRIMARY KEY, revenue numeric(14,2));
CREATE TABLE staging.raw_events (id bigint PRIMARY KEY, payload jsonb);

-- Business roles that PRIVEX governs (NOLOGIN group roles; people log in through their own roles).
CREATE ROLE analyst_neha NOLOGIN;
CREATE ROLE engineer_rohan NOLOGIN;
CREATE ROLE reporting_ro NOLOGIN;
GRANT USAGE ON SCHEMA marts TO reporting_ro;
GRANT SELECT ON marts.revenue_daily TO reporting_ro;

-- The PRIVEX connector account (password set by the operator, see above).
CREATE ROLE privex_connector LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
GRANT CONNECT ON DATABASE analytics TO privex_connector;
GRANT USAGE ON SCHEMA marts, staging TO privex_connector WITH GRANT OPTION;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA marts TO privex_connector WITH GRANT OPTION;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA staging TO privex_connector WITH GRANT OPTION;
