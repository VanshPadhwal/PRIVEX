"""Per-organisation key/value settings (``system_settings``; RLS limits rows to the current tenant)."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.session import require_org
from app.models import SystemSetting


def get_setting(db: Session, key: str) -> SystemSetting | None:
    return db.scalar(select(SystemSetting).where(SystemSetting.org_id == require_org(db), SystemSetting.key == key))


def put_setting(db: Session, key: str, value: dict, updated_by: str | None) -> SystemSetting:
    row = get_setting(db, key)
    if row is None:
        row = SystemSetting(org_id=require_org(db), key=key, value=value, updated_by=updated_by)
        db.add(row)
    else:
        row.value = value
        row.updated_by = updated_by
    db.flush()
    return row
