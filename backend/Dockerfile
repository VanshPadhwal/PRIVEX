# PRIVEX API image. Runs migrations on start, then uvicorn as a non-root user.
FROM python:3.12-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
COPY --from=ghcr.io/astral-sh/uv:0.11.8 /uv /usr/local/bin/uv
WORKDIR /app

# Dependencies first (cached layer), then the application code.
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY alembic.ini ./
COPY alembic ./alembic
COPY app ./app
RUN uv sync --frozen --no-dev

RUN useradd --system --uid 10001 --no-create-home privex && chown -R privex /app
USER privex
ENV PATH="/app/.venv/bin:$PATH" PRIVEX_ENV=production
EXPOSE 8000
# Migrations run as the owner; if a separate runtime role is configured it is (re)granted least privilege.
CMD ["sh", "-c", "alembic upgrade head && if [ -n \"$PRIVEX_MIGRATION_DATABASE_URL\" ]; then privex grant-app-role; fi && exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips=\"${FORWARDED_ALLOW_IPS:-127.0.0.1}\""]
