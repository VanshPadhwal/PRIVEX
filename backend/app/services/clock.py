"""Time sources.

``utcnow()`` is real wall-clock time and is used for security decisions (sessions, tokens,
lockouts) and audit timestamps. ``business_now()`` adds the demo-clock offset, which exists only
when demo mode is enabled; it drives grant expiry so demos can show expiration.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from app.core.config import get_settings

DEMO_CLOCK_KEY = "demo_clock_offset_ms"


def utcnow() -> datetime:
    return datetime.now(UTC)


def demo_offset_ms(db: Session) -> int:
    if not get_settings().demo_mode:
        return 0
    from app.services.settings_store import get_setting

    row = get_setting(db, DEMO_CLOCK_KEY)
    return int(row.value.get("ms", 0)) if row else 0


def business_now(db: Session) -> datetime:
    return utcnow() + timedelta(milliseconds=demo_offset_ms(db))
