"""Effective request/access policy for the current organisation.

Organisations may tighten the platform limits in their settings, never loosen them: each value is
the stricter of the organisation's setting and the platform configuration.
"""

from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.session import current_org


@dataclass(frozen=True)
class Policy:
    min_justification_chars: int
    max_privileged_hours: int
    max_break_glass_hours: int
    request_sla_days: int


def effective_policy(db: Session) -> Policy:
    from app.models import Organization
    from app.services.tenancy import org_settings

    s = get_settings()
    base = Policy(20, s.max_privileged_hours, s.max_break_glass_hours, s.request_sla_days)
    org_id = current_org(db)
    org = db.get(Organization, org_id) if org_id else None
    if org is None:
        return base
    o = org_settings(org)
    return Policy(
        max(base.min_justification_chars, o.min_justification_chars),
        min(base.max_privileged_hours, o.max_privileged_hours),
        min(base.max_break_glass_hours, o.max_break_glass_hours),
        min(base.request_sla_days, o.request_sla_days),
    )
