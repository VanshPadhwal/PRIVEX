import { useMemo } from 'react';
import { useStore } from '../context/AppStore';
import { computeEffective, isAssignmentActive } from '../services/permissions';
import { isOpenFinding, riskScore } from '../services/risk';

/** Organisation-wide metrics, all calculated from live application state. */
export function useMetrics() {
  const { state, now } = useStore();
  return useMemo(() => {
    const active = state.assignments.filter((a) => isAssignmentActive(a, now));
    const effectiveByEmp = new Map(state.employees.map((e) => [e.id, computeEffective(e, state, now)]));
    const effectiveTotal = [...effectiveByEmp.values()].reduce((n, l) => n + l.length, 0);
    const temp = active.filter((a) => a.isTemporary);
    const expiring = temp.filter((a) => new Date(a.expiresAt!).getTime() - now.getTime() <= 7 * 86_400_000);
    const expiring24 = temp.filter((a) => new Date(a.expiresAt!).getTime() - now.getTime() <= 86_400_000);
    const openFindings = state.findings.filter(isOpenFinding);
    const highRisk = openFindings.filter((f) => f.severity === 'Critical' || f.severity === 'High');
    const overprivileged = new Set(openFindings.filter((f) => ['excessive_privilege', 'unused_permission', 'conflicting_permissions', 'sensitive_exposure', 'former_employee'].includes(f.type)).flatMap((f) => (f.employeeId ? [f.employeeId] : []))).size;
    const pendingRequests = state.requests.filter((r) => r.status === 'Pending');
    const pendingExtensions = temp.flatMap((a) => a.extensions.filter((x) => x.status === 'Pending'));
    const reviewItemsPending = state.campaigns.filter((c) => c.status === 'Active').reduce((n, c) => n + c.items.filter((i) => !i.decision).length, 0);
    const emergencyReviews = state.emergencies.filter((e) => e.status !== 'Active' && e.review.status === 'Pending').length;
    const activeEmergencies = state.emergencies.filter((e) => e.status === 'Active').length;
    const adminHolders = state.employees.filter((e) => (effectiveByEmp.get(e.id) ?? []).some((x) => x.privileges.includes('ADMIN'))).length;
    return {
      employees: state.employees.length,
      activeEmployees: state.employees.filter((e) => e.status === 'active').length,
      databases: state.databases.length,
      activeGrants: active.length,
      effectiveTotal,
      effectiveByEmp,
      pendingRequests: pendingRequests.length,
      pendingExtensions: pendingExtensions.length,
      temporary: temp.length,
      expiring: expiring.length,
      expiring24: expiring24.length,
      openFindings: openFindings.length,
      highRisk: highRisk.length,
      overprivileged,
      reviewItemsPending,
      emergencyReviews,
      activeEmergencies,
      adminHolders,
      riskScore: riskScore(state.findings),
    };
  }, [state, now]);
}
