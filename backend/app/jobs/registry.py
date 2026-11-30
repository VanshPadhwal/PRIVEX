"""Registered background jobs. Populated as features land (expiry, emergency, reviews, risk)."""

from app.jobs.scheduler import JobFn

JOBS: dict[str, JobFn] = {}
