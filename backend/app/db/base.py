"""Declarative base with a naming convention so Alembic produces stable constraint names."""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, MetaData, func, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

NAMING = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING)


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)


class TenantMixin:
    """Row belongs to one organisation.

    ``org_id`` defaults to the transaction's tenant context (``privex_current_org()``, which raises
    when no context is set), and PostgreSQL Row-Level Security limits every query to that tenant.
    Application code never needs to pass ``org_id`` explicitly and cannot reach another tenant's rows.
    """

    org_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("organizations.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
        server_default=text("privex_current_org()"),
    )
