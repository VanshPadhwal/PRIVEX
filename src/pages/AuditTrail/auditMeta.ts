import type { AuditAction } from '../../types';

export const ACTION_CATEGORY: Record<AuditAction, string> = {
  REQUEST_SUBMITTED: 'Requests',
  REQUEST_APPROVED: 'Approvals',
  REQUEST_REJECTED: 'Rejections',
  REQUEST_CANCELLED: 'Requests',
  REQUEST_EXPIRED: 'Expirations',
  ACCESS_GRANTED: 'Grants',
  ACCESS_REVOKED: 'Revocations',
  ACCESS_MODIFIED: 'Grants',
  ACCESS_EXPIRED: 'Expirations',
  ACCESS_EXTENDED: 'Grants',
  EXTENSION_REQUESTED: 'Requests',
  EXTENSION_REJECTED: 'Rejections',
  EXPIRY_WARNING: 'Expirations',
  EMERGENCY_ACTIVATED: 'Emergency access',
  EMERGENCY_REVOKED: 'Emergency access',
  EMERGENCY_EXPIRED: 'Emergency access',
  EMERGENCY_REVIEWED: 'Emergency access',
  EMERGENCY_ACTION_LOGGED: 'Emergency access',
  EMPLOYEE_ONBOARDED: 'Joiner / Mover / Leaver',
  EMPLOYEE_TRANSFERRED: 'Joiner / Mover / Leaver',
  EMPLOYEE_DEACTIVATED: 'Joiner / Mover / Leaver',
  EMPLOYEE_SUSPENDED: 'Joiner / Mover / Leaver',
  MEMBERSHIP_ADDED: 'Grants',
  MEMBERSHIP_REMOVED: 'Revocations',
  RISK_DETECTED: 'Risk',
  RISK_STATUS_CHANGED: 'Risk',
  RISK_REMEDIATED: 'Risk',
  REVIEW_DECISION: 'Access reviews',
  REVIEW_CAMPAIGN_CREATED: 'Access reviews',
  RECOMMENDATION_APPLIED: 'Grants',
  SETTINGS_CHANGED: 'System',
};

export function actionLabel(a: AuditAction): string {
  const s = a.toLowerCase().replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
