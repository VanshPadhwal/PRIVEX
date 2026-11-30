"""Import every model so ``Base.metadata`` is complete (Alembic autogenerate, tests)."""

from app.models.access import AccessGrant, AccessRequest, ApprovalRecord, GrantExtension
from app.models.directory import (
    Department,
    DepartmentBaselineGroup,
    Employee,
    EmployeeActivity,
    EmployeeRole,
    GovernanceRole,
    Group,
    GroupMember,
    GroupRole,
    RoleParent,
)
from app.models.governance import (
    DismissedRecommendation,
    EmergencyAction,
    EmergencySession,
    Notification,
    ReviewCampaign,
    ReviewItem,
    RiskFinding,
    RiskFindingGrant,
    RiskFindingHistory,
    RiskFindingNote,
    RiskRemediation,
)
from app.models.identity import AuthSession, AuthToken, LoginAttempt, UserAccount
from app.models.inventory import ActivityDaily, DatabaseAsset, DatabaseOwner, DbColumn, DbSchema, DbTable
from app.models.platform import AuditEvent, ConnectorOperation, DbConnection, JobRun, SystemSetting

__all__ = [
    "AccessGrant", "AccessRequest", "ApprovalRecord", "GrantExtension",
    "Department", "DepartmentBaselineGroup", "Employee", "EmployeeActivity", "EmployeeRole", "GovernanceRole", "Group", "GroupMember", "GroupRole", "RoleParent",
    "DismissedRecommendation", "EmergencyAction", "EmergencySession", "Notification", "ReviewCampaign", "ReviewItem",
    "RiskFinding", "RiskFindingGrant", "RiskFindingHistory", "RiskFindingNote", "RiskRemediation",
    "AuthSession", "AuthToken", "LoginAttempt", "UserAccount",
    "ActivityDaily", "DatabaseAsset", "DatabaseOwner", "DbColumn", "DbSchema", "DbTable",
    "AuditEvent", "ConnectorOperation", "DbConnection", "JobRun", "SystemSetting",
]
