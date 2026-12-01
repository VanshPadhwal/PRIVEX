// PRIVEX — core domain model. Every entity in the application is typed here.

export type Privilege =
  | 'SELECT'
  | 'INSERT'
  | 'UPDATE'
  | 'DELETE'
  | 'EXECUTE'
  | 'CREATE'
  | 'ALTER'
  | 'DROP'
  | 'ADMIN';

export const ALL_PRIVILEGES: Privilege[] = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'EXECUTE', 'CREATE', 'ALTER', 'DROP', 'ADMIN'];
export const WRITE_PRIVILEGES: Privilege[] = ['INSERT', 'UPDATE', 'DELETE'];
export const DDL_PRIVILEGES: Privilege[] = ['CREATE', 'ALTER', 'DROP'];
export const PRIVILEGED: Privilege[] = ['CREATE', 'ALTER', 'DROP', 'ADMIN'];

export type DatabaseEngine = 'PostgreSQL' | 'MySQL' | 'SQL Server' | 'Oracle' | 'MongoDB';
export type Environment = 'Production' | 'Staging' | 'Development' | 'Analytics';
export type Criticality = 'Critical' | 'High' | 'Medium' | 'Low';
export type Sensitivity = 'Restricted' | 'Confidential' | 'Internal' | 'Public';
export type Severity = 'Critical' | 'High' | 'Medium' | 'Low';
export type DataClass = 'PII' | 'Financial' | 'Credential' | 'Health' | 'Compensation';

export interface Department {
  id: string;
  name: string;
  code: string;
  headId: string;
  costCenter: string;
  description: string;
  /** Groups every member of this department should receive (Joiner baseline). */
  baselineGroupIds: string[];
}

export type EmployeeStatus = 'active' | 'suspended' | 'terminated';
export type AccountType = 'human' | 'shared' | 'service';

export interface ActivityProfile {
  lastLoginAt: string | null;
  loginCount30d: number;
  offHoursSessions30d: number;
  rowsRead30d: number;
  failedLogins30d: number;
  anomalyAcknowledged?: boolean;
}

export interface Employee {
  id: string;
  name: string;
  email: string;
  title: string;
  departmentId: string;
  managerId: string | null;
  status: EmployeeStatus;
  accountType: AccountType;
  location: string;
  hireDate: string;
  terminationDate?: string;
  /** Group memberships (inherit roles from the group). */
  groupIds: string[];
  /** Roles assigned directly to the person. */
  roleIds: string[];
  activity: ActivityProfile;
  /** Owner accountable for a shared / service account. */
  ownerId?: string;
}

export type RoleKind = 'business' | 'database' | 'administrative';

export interface Role {
  id: string;
  name: string;
  kind: RoleKind;
  description: string;
  /** Roles whose permissions this role inherits (nested roles). */
  parentRoleIds: string[];
  /** Engine-native name of the role where it exists in a specific engine. */
  nativeName?: string;
  databaseId?: string;
}

export interface Group {
  id: string;
  name: string;
  description: string;
  departmentId: string | null;
  roleIds: string[];
  ownerId: string;
}

export type PrincipalType = 'employee' | 'group' | 'role';
export type AssignmentStatus = 'active' | 'revoked' | 'expired';
export type AssignmentSource = 'baseline' | 'manual' | 'request' | 'emergency' | 'joiner' | 'migration';

export interface Scope {
  databaseId: string;
  schema?: string;
  table?: string;
}

export interface ExtensionRequest {
  id: string;
  requestedHours: number;
  reason: string;
  requestedAt: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  decidedBy?: string;
  decidedAt?: string;
}

export interface PermissionAssignment extends Scope {
  id: string;
  principalType: PrincipalType;
  principalId: string;
  privileges: Privilege[];
  grantedBy: string;
  grantedAt: string;
  expiresAt?: string;
  isTemporary: boolean;
  status: AssignmentStatus;
  source: AssignmentSource;
  requestId?: string;
  emergencyId?: string;
  lastUsedAt?: string | null;
  usageCount30d?: number;
  extensions: ExtensionRequest[];
  expiryWarned?: boolean;
  revokedAt?: string;
  revokedBy?: string;
  note?: string;
}

export interface Column {
  name: string;
  type: string;
  dataClass?: DataClass;
  description?: string;
}

export interface Table {
  name: string;
  description: string;
  /** Plural noun used by the Permission Explainer, e.g. "customer records". */
  noun: string;
  rowCount: number;
  columns: Column[];
}

export interface Schema {
  name: string;
  description: string;
  tables: Table[];
}

export interface DatabaseAsset {
  id: string;
  name: string;
  engine: DatabaseEngine;
  version: string;
  environment: Environment;
  ownerId: string;
  criticality: Criticality;
  sensitivity: Sensitivity;
  host: string;
  description: string;
  departmentId: string;
  schemas: Schema[];
}

export type RequestStatus = 'Pending' | 'Approved' | 'Rejected' | 'Expired' | 'Cancelled';

export interface AccessRequest extends Scope {
  id: string;
  requesterId: string;
  privileges: Privilege[];
  /** Hours of access requested; null means permanent. */
  durationHours: number | null;
  justification: string;
  ticketRef?: string;
  status: RequestStatus;
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
  comment?: string;
  assignmentId?: string;
  /** Distinct approvers the organisation's policy requires (server); 1 when absent. */
  approvalsRequired?: number;
  /** Partial approvals recorded so far for a multi-approver request. */
  approvals?: { by: string; at: string }[];
}

export type RiskType =
  | 'dormant_account'
  | 'excessive_privilege'
  | 'unused_permission'
  | 'shared_credentials'
  | 'former_employee'
  | 'long_running_temporary'
  | 'conflicting_permissions'
  | 'sensitive_exposure'
  | 'unusual_access'
  // Server-only rules (detected by the API, never by the offline engine)
  | 'privilege_escalation'
  | 'expired_access'
  | 'emergency_review_overdue'
  | 'revocation_failed';

export type FindingStatus = 'Open' | 'Investigating' | 'Remediated' | 'Risk Accepted' | 'False Positive';

export interface FindingNote {
  at: string;
  by: string;
  text: string;
}

export interface RiskFinding {
  id: string;
  /** Deterministic detection key: type + subject. */
  key: string;
  type: RiskType;
  severity: Severity;
  title: string;
  employeeId?: string;
  databaseId?: string;
  groupId?: string;
  assignmentIds: string[];
  resource: string;
  description: string;
  evidence: string[];
  explanation: string;
  remediation: string;
  status: FindingStatus;
  detectedAt: string;
  updatedAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
  resolution?: string;
  notes: FindingNote[];
}

export type ReviewDecision = 'keep' | 'revoke' | 'modify';

export interface ReviewItem {
  id: string;
  employeeId: string;
  databaseId: string;
  schema?: string;
  table?: string;
  privileges: Privilege[];
  assignmentId: string;
  origin: 'direct' | 'group' | 'role';
  /** First hop from the employee (group or role id) for inherited access. */
  viaId?: string;
  viaLabel: string;
  decision?: ReviewDecision;
  modifiedPrivileges?: Privilege[];
  comment?: string;
  decidedAt?: string;
  decidedBy?: string;
}

export interface ReviewCampaign {
  id: string;
  name: string;
  description: string;
  reviewerId: string;
  createdAt: string;
  deadline: string;
  status: 'Active' | 'Completed';
  items: ReviewItem[];
}

export type EmergencyStatus = 'Requested' | 'Active' | 'Expired' | 'Revoked' | 'Rejected';

export interface EmergencyAccess {
  id: string;
  requesterId: string;
  databaseId: string;
  schema?: string;
  privileges: Privilege[];
  reason: string;
  incidentRef: string;
  durationHours: number;
  /** Set once access starts (immediately for eligible responders, at approval otherwise). */
  activatedAt: string;
  expiresAt: string;
  status: EmergencyStatus;
  /** 'break_glass' = activated by an eligible responder; 'approved' = activated after approval. */
  activationMode?: 'break_glass' | 'approved';
  requestedAt?: string;
  approvedBy?: string;
  approvedAt?: string;
  decisionComment?: string;
  endedAt?: string;
  assignmentId: string;
  actions: { at: string; text: string }[];
  review: {
    status: 'Pending' | 'Completed';
    reviewerId?: string;
    completedAt?: string;
    outcome?: 'Justified' | 'Not justified' | 'Needs follow-up';
    notes?: string;
  };
}

export type AuditAction =
  | 'REQUEST_SUBMITTED'
  | 'REQUEST_APPROVED'
  | 'REQUEST_REJECTED'
  | 'REQUEST_CANCELLED'
  | 'REQUEST_EXPIRED'
  | 'ACCESS_GRANTED'
  | 'ACCESS_REVOKED'
  | 'ACCESS_MODIFIED'
  | 'ACCESS_EXPIRED'
  | 'ACCESS_EXTENDED'
  | 'EXTENSION_REQUESTED'
  | 'EXTENSION_REJECTED'
  | 'EXPIRY_WARNING'
  | 'EMERGENCY_ACTIVATED'
  | 'EMERGENCY_REVOKED'
  | 'EMERGENCY_EXPIRED'
  | 'EMERGENCY_REVIEWED'
  | 'EMERGENCY_ACTION_LOGGED'
  | 'EMPLOYEE_ONBOARDED'
  | 'EMPLOYEE_TRANSFERRED'
  | 'EMPLOYEE_DEACTIVATED'
  | 'EMPLOYEE_SUSPENDED'
  | 'MEMBERSHIP_ADDED'
  | 'MEMBERSHIP_REMOVED'
  | 'RISK_DETECTED'
  | 'RISK_STATUS_CHANGED'
  | 'RISK_REMEDIATED'
  | 'REVIEW_DECISION'
  | 'REVIEW_CAMPAIGN_CREATED'
  | 'RECOMMENDATION_APPLIED'
  | 'SETTINGS_CHANGED';

export interface AuditEvent {
  id: string;
  timestamp: string;
  actorId: string; // employee id or 'system'
  action: AuditAction;
  employeeId?: string;
  resource: string;
  databaseId?: string;
  previousState: string;
  newState: string;
  details: string;
}

export interface AppNotification {
  id: string;
  at: string;
  title: string;
  body: string;
  severity: 'info' | 'success' | 'warning' | 'critical';
  link?: string;
  read: boolean;
}

export interface DailyActivity {
  date: string; // yyyy-MM-dd
  databaseId: string;
  sessions: number;
  queries: number;
}

export interface AppState {
  version: number;
  currentUserId: string;
  timeOffsetMs: number;
  /** Server runs in demo mode (fictional organisation, demo clock). Absent in prototype data. */
  demoMode?: boolean;
  seq: { event: number; request: number; assignment: number; risk: number; emergency: number; notification: number; campaign: number; employee: number };
  departments: Department[];
  employees: Employee[];
  groups: Group[];
  roles: Role[];
  databases: DatabaseAsset[];
  assignments: PermissionAssignment[];
  requests: AccessRequest[];
  findings: RiskFinding[];
  campaigns: ReviewCampaign[];
  emergencies: EmergencyAccess[];
  audit: AuditEvent[];
  notifications: AppNotification[];
  activity: DailyActivity[];
  dismissedRecommendations: string[];
}
