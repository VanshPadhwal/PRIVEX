"""Access review (certification) campaigns."""

from __future__ import annotations

from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import Conflict, Forbidden, NotFound, PolicyViolation
from app.models import AccessGrant, Employee, ReviewCampaign, ReviewItem
from app.services import audit
from app.services.authz import Principal, normalise_privileges, require_permission
from app.services.clock import business_now
from app.services.common import ADMINS, emp_name, next_id, notify, scope_label
from app.services.governance import new_grant, revoke_grant_row
from app.services.graph import load_graph
from app.services.people import remove_membership
from app.services.permissions import compute_effective


def build_items(db: Session, campaign_id: str, employee_ids: list[str], database_ids: list[str] | None) -> list[ReviewItem]:
    graph = load_graph(db, include_catalogue=False)
    now = business_now(db)
    items: list[ReviewItem] = []
    n = 0
    for eid in employee_ids:
        emp = graph.employees.get(eid)
        if not emp:
            raise PolicyViolation(f"Unknown employee {eid}.")
        for e in compute_effective(emp, graph, now):
            if database_ids and e.database_id not in database_ids:
                continue
            n += 1
            items.append(
                ReviewItem(
                    id=f"{campaign_id}-{n}",
                    campaign_id=campaign_id,
                    position=n,
                    employee_id=emp.id,
                    database_id=e.database_id,
                    schema_name=e.schema,
                    table_name=e.table,
                    privileges=e.privileges,
                    grant_id=e.grant.id,
                    origin=e.origin,
                    via_id=e.via_id,
                    via_label=e.via_label,
                )
            )
    return items


def create_campaign(
    db: Session,
    p: Principal,
    *,
    name: str,
    description: str,
    reviewer_id: str,
    employee_ids: list[str],
    database_ids: list[str] | None,
    deadline_days: int,
) -> ReviewCampaign:
    require_permission(p, "reviews.manage", "Only security officers and governance administrators can manage access reviews.")
    reviewer = db.get(Employee, reviewer_id)
    if not reviewer or reviewer.status != "active":
        raise PolicyViolation("The reviewer must be an active employee.")
    if not employee_ids:
        raise PolicyViolation("Select at least one employee to review.")
    if reviewer_id in employee_ids:
        raise PolicyViolation("A reviewer cannot certify their own access; choose another reviewer or remove them from the scope.")
    if not (1 <= deadline_days <= 90):
        raise PolicyViolation("Deadline must be 1–90 days.")
    now = business_now(db)
    cid = next_id(db, "seq_campaign", "CMP-{:03d}")
    c = ReviewCampaign(
        id=cid,
        name=name.strip(),
        description=description.strip(),
        reviewer_id=reviewer_id,
        created_by=p.employee_id,
        deadline=now + timedelta(days=deadline_days),
        status="Active",
    )
    db.add(c)
    db.flush()
    items = build_items(db, cid, employee_ids, database_ids)
    db.add_all(items)
    audit.record(
        db,
        action="REVIEW_CAMPAIGN_CREATED",
        actor_id=p.employee_id,
        resource=c.name,
        previous_state="—",
        new_state=f"Active · {len(items)} items",
        details=f"Reviewer: {reviewer.name}; deadline {c.deadline.date().isoformat()}",
    )
    notify(
        db, [reviewer_id], title="Review campaign assigned", body=f"Certify {len(items)} permissions in “{c.name}”.", link="/access-reviews"
    )
    db.commit()
    return c


def decide_item(
    db: Session, p: Principal, *, campaign_id: str, item_id: str, decision: str, comment: str, modified_privileges: list[str] | None
) -> ReviewItem:
    c = db.scalar(select(ReviewCampaign).where(ReviewCampaign.id == campaign_id).with_for_update())
    if not c:
        raise NotFound("Campaign not found.")
    if c.reviewer_id != p.employee_id and not p.has("reviews.manage"):
        raise Forbidden("Only the assigned reviewer or a governance administrator can decide review items.")
    if c.status != "Active":
        raise Conflict("This campaign is completed.")
    item = db.scalar(select(ReviewItem).where(ReviewItem.id == item_id, ReviewItem.campaign_id == campaign_id).with_for_update())
    if not item:
        raise NotFound("Review item not found.")
    if item.decision:
        raise Conflict("This item has already been decided.", code="already_decided")
    if item.employee_id == p.employee_id:
        raise Forbidden("You cannot certify your own access.")
    if decision not in ("keep", "revoke", "modify"):
        raise PolicyViolation("Unknown decision.")
    mods = normalise_privileges(modified_privileges or []) if decision == "modify" else None
    if decision != "keep" and len(comment.strip()) < 5:
        raise PolicyViolation("Explain revoke and modify decisions (at least 5 characters).")
    now = business_now(db)
    item.decision, item.comment, item.decided_at, item.decided_by, item.modified_privileges = (
        decision,
        comment.strip() or None,
        now,
        p.employee_id,
        mods,
    )
    label = scope_label(db, item.database_id, item.schema_name, item.table_name)
    reason = f"Access review {c.id} decision: {decision}. {comment.strip()}"
    audit.record(
        db,
        action="REVIEW_DECISION",
        actor_id=p.employee_id,
        employee_id=item.employee_id,
        resource=label,
        database_id=item.database_id,
        previous_state=f"{', '.join(item.privileges)} via {item.via_label}",
        new_state="Certified (keep)" if decision == "keep" else "Revoke" if decision == "revoke" else f"Modify → {', '.join(mods or [])}",
        details=f"{c.name}: {comment.strip() or 'no comment'}",
    )
    emp = db.get(Employee, item.employee_id)
    grant = db.scalar(select(AccessGrant).where(AccessGrant.id == item.grant_id).with_for_update())
    via_kind = "group" if (item.via_id or "").startswith("G") else "role"
    if decision == "revoke":
        if item.origin == "direct" and grant:
            revoke_grant_row(db, grant, actor=p.employee_id, reason=reason)
        elif emp and item.via_id:
            remove_membership(db, emp, via_kind, item.via_id, actor=p.employee_id, reason=reason)
    if decision == "modify" and mods:
        if item.origin == "direct" and grant and grant.status == "active":
            prev = ", ".join(grant.privileges)
            grant.privileges = mods
            audit.record(
                db,
                action="ACCESS_MODIFIED",
                actor_id=p.employee_id,
                employee_id=item.employee_id,
                resource=label,
                database_id=item.database_id,
                previous_state=prev,
                new_state=", ".join(mods),
                details=reason,
            )
        elif emp and item.via_id:
            remove_membership(db, emp, via_kind, item.via_id, actor=p.employee_id, reason=reason)
            ng = new_grant(
                db,
                actor=p.employee_id,
                principal_type="employee",
                principal_id=emp.id,
                database_id=item.database_id,
                schema=item.schema_name,
                table=item.table_name,
                privileges=mods,
                expires_hours=None,
                source="manual",
                note=f"Replaces inherited access via {item.via_label} after review {c.id}.",
            )
            audit.record(
                db,
                action="ACCESS_GRANTED",
                actor_id=p.employee_id,
                employee_id=emp.id,
                resource=label,
                database_id=item.database_id,
                previous_state=f"Inherited via {item.via_label}",
                new_state=f"{', '.join(ng.privileges)} (direct)",
                details=reason,
            )
    db.flush()
    # Close sibling items whose access disappeared with this decision (e.g. a removed group membership).
    if emp and decision != "keep":
        graph = load_graph(db, include_catalogue=False)
        eff = compute_effective(graph.employees[emp.id], graph, now)
        held = {(e.grant.id, e.origin, e.via_id or "") for e in eff}
        for other in db.scalars(
            select(ReviewItem).where(ReviewItem.campaign_id == c.id, ReviewItem.employee_id == emp.id, ReviewItem.decision.is_(None))
        ):
            if (other.grant_id, other.origin, other.via_id or "") not in held:
                other.decision, other.comment, other.decided_at, other.decided_by = (
                    "revoke",
                    f"Closed automatically: access already removed by decision on {item.id}.",
                    now,
                    p.employee_id,
                )
    db.flush()
    if all(i.decision for i in db.scalars(select(ReviewItem).where(ReviewItem.campaign_id == c.id))):
        c.status = "Completed"
        notify(
            db,
            [c.reviewer_id, ADMINS],
            title="Access review completed",
            body=f"{c.name} is 100% complete.",
            severity="success",
            link="/access-reviews",
        )
    db.commit()
    return item


__all__ = ["create_campaign", "decide_item", "build_items", "emp_name"]
