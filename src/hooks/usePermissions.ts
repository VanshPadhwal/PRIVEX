import { useMemo } from 'react';
import { useStore } from '../context/AppStore';
import { canDecideOnDatabase, canRevokeGrant, decisionBlockReason, hasPermission, isGovernanceAdmin } from '../services/authz';

/** What the signed-in person may do: presentation hints only; the server enforces every rule. */
export function usePermissions() {
  const { state } = useStore();
  const me = state.currentUserId;
  return useMemo(
    () => ({
      me,
      isAdmin: isGovernanceAdmin(me),
      can: (permission: string) => hasPermission(me, permission),
      canDecideDb: (databaseId: string) => canDecideOnDatabase(state, me, databaseId),
      blockReason: (subjectId: string, databaseId: string, noun?: string) => decisionBlockReason(state, me, subjectId, databaseId, noun),
      canRevoke: (holderId: string, databaseId: string) => canRevokeGrant(state, me, holderId, databaseId),
    }),
    [state, me],
  );
}
