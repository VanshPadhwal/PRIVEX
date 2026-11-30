"""Outbound messages (password reset).

No email provider is configured in this repository. The console mailer prints reset links to the
server log **only in development/test**; in production it logs that delivery is not configured and
sends nothing, so a real SMTP/API mailer must be added before enabling self-service password reset.
"""

from __future__ import annotations

import logging
from functools import lru_cache
from typing import Protocol

from app.core.config import get_settings

log = logging.getLogger("privex.mail")


class Mailer(Protocol):
    def send_password_reset(self, to: str, token: str) -> None: ...


class ConsoleMailer:
    def __init__(self, deliver: bool):
        self.deliver = deliver
        self.outbox: list[tuple[str, str]] = []  # used by tests

    def send_password_reset(self, to: str, token: str) -> None:
        if not self.deliver:
            log.warning("password reset requested but no mail delivery is configured", extra={"to_domain": to.split("@")[-1]})
            return
        self.outbox.append((to, token))
        # Development only: the link is printed so the flow can be exercised without email.
        print(f"[privex dev mailer] password reset for {to}: /reset-password?token={token}", flush=True)  # noqa: T201


@lru_cache
def get_mailer() -> Mailer:
    return ConsoleMailer(deliver=get_settings().env in ("development", "test"))
