"""Governed database inventory: databases, owners, schemas, tables, columns and usage telemetry."""

from __future__ import annotations

from datetime import date

from sqlalchemy import BigInteger, Boolean, Date, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TenantMixin, TimestampMixin
from app.models.common import IdStr, in_check

ENGINES = ("PostgreSQL", "MySQL", "SQL Server", "Oracle", "MongoDB")
ENVIRONMENTS = ("Production", "Staging", "Development", "Analytics")
LEVELS = ("Critical", "High", "Medium", "Low")
SENSITIVITIES = ("Restricted", "Confidential", "Internal", "Public")
DATA_CLASSES = ("PII", "Financial", "Credential", "Health", "Compensation")


class DatabaseAsset(TenantMixin, TimestampMixin, Base):
    __tablename__ = "databases"
    __table_args__ = (
        in_check("engine", ENGINES, "engine_valid"),
        in_check("environment", ENVIRONMENTS, "environment_valid"),
        in_check("criticality", LEVELS, "criticality_valid"),
        in_check("sensitivity", SENSITIVITIES, "sensitivity_valid"),
        UniqueConstraint("org_id", "name", name="uq_databases_org_name"),
    )
    id: Mapped[str] = mapped_column(IdStr, primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    engine: Mapped[str] = mapped_column(String(16))
    version: Mapped[str] = mapped_column(String(64), default="", server_default="")
    environment: Mapped[str] = mapped_column(String(16))
    criticality: Mapped[str] = mapped_column(String(16))
    sensitivity: Mapped[str] = mapped_column(String(16))
    host: Mapped[str] = mapped_column(String(255), default="", server_default="")
    description: Mapped[str] = mapped_column(Text, default="", server_default="")
    department_id: Mapped[str | None] = mapped_column(IdStr, ForeignKey("departments.id", ondelete="SET NULL"))
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")

    owners: Mapped[list[DatabaseOwner]] = relationship(cascade="all, delete-orphan")
    schemas: Mapped[list[DbSchema]] = relationship(cascade="all, delete-orphan", order_by="DbSchema.position")


class DatabaseOwner(TenantMixin, Base):
    """Data owner(s) accountable for a database; exactly one is primary."""

    __tablename__ = "database_owners"
    database_id: Mapped[str] = mapped_column(IdStr, ForeignKey("databases.id", ondelete="CASCADE"), primary_key=True)
    employee_id: Mapped[str] = mapped_column(IdStr, ForeignKey("employees.id", ondelete="RESTRICT"), primary_key=True, index=True)
    is_primary: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")


class DbSchema(TenantMixin, Base):
    __tablename__ = "db_schemas"
    __table_args__ = (UniqueConstraint("database_id", "name", name="uq_db_schemas_database_name"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    database_id: Mapped[str] = mapped_column(IdStr, ForeignKey("databases.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(128))
    description: Mapped[str] = mapped_column(Text, default="", server_default="")
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    tables: Mapped[list[DbTable]] = relationship(cascade="all, delete-orphan", order_by="DbTable.position")


class DbTable(TenantMixin, Base):
    __tablename__ = "db_tables"
    __table_args__ = (UniqueConstraint("schema_id", "name", name="uq_db_tables_schema_name"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    schema_id: Mapped[int] = mapped_column(ForeignKey("db_schemas.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(128))
    description: Mapped[str] = mapped_column(Text, default="", server_default="")
    noun: Mapped[str] = mapped_column(String(120), default="records", server_default="records")
    row_count: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    columns: Mapped[list[DbColumn]] = relationship(cascade="all, delete-orphan", order_by="DbColumn.position")


class DbColumn(TenantMixin, Base):
    __tablename__ = "db_columns"
    __table_args__ = (
        UniqueConstraint("table_id", "name", name="uq_db_columns_table_name"),
        in_check("data_class", DATA_CLASSES, "data_class_valid"),
    )
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    table_id: Mapped[int] = mapped_column(ForeignKey("db_tables.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(128))
    type: Mapped[str] = mapped_column(String(64))
    data_class: Mapped[str | None] = mapped_column(String(16))
    description: Mapped[str] = mapped_column(Text, default="", server_default="")
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class ActivityDaily(TenantMixin, Base):
    """Daily session/query counts per database. Seeded demo telemetry unless ``source='observed'``."""

    __tablename__ = "activity_daily"
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    database_id: Mapped[str] = mapped_column(IdStr, ForeignKey("databases.id", ondelete="CASCADE"), primary_key=True)
    sessions: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    queries: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    source: Mapped[str] = mapped_column(String(16), default="demo", server_default="demo")
