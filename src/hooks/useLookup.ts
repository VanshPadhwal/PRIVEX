import { useMemo } from 'react';
import { useStore } from '../context/AppStore';

/** Fast id → entity lookups over the current state. */
export function useLookup() {
  const { state } = useStore();
  return useMemo(() => {
    const emp = new Map(state.employees.map((e) => [e.id, e]));
    const db = new Map(state.databases.map((d) => [d.id, d]));
    const dept = new Map(state.departments.map((d) => [d.id, d]));
    const group = new Map(state.groups.map((g) => [g.id, g]));
    const role = new Map(state.roles.map((r) => [r.id, r]));
    return {
      emp: (id?: string | null) => (id ? emp.get(id) : undefined),
      empName: (id?: string | null) => (id === 'system' ? 'PRIVEX System' : (id && emp.get(id)?.name) || '—'),
      db: (id?: string) => (id ? db.get(id) : undefined),
      dbName: (id?: string) => (id && db.get(id)?.name) || '—',
      dept: (id?: string | null) => (id ? dept.get(id) : undefined),
      deptName: (id?: string | null) => (id && dept.get(id)?.name) || '—',
      group: (id: string) => group.get(id),
      role: (id: string) => role.get(id),
    };
  }, [state.employees, state.databases, state.departments, state.groups, state.roles]);
}
