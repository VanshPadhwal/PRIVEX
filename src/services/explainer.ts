// PRIVEX Permission Explainer — converts technical grants into plain English.

import type { DatabaseAsset, Privilege, Scope, Severity } from '../types';
import { listJoin } from '../utils/format';
import type { AccessDiff } from './permissions';
import { expandPrivileges } from './permissions';

export const PRIVILEGE_INFO: Record<Privilege, { label: string; short: string; risk: Severity; category: 'Read' | 'Write' | 'Structure' | 'Admin' | 'Execute' }> = {
  SELECT: { label: 'Read data', short: 'view', risk: 'Low', category: 'Read' },
  INSERT: { label: 'Add rows', short: 'add new', risk: 'Medium', category: 'Write' },
  UPDATE: { label: 'Change rows', short: 'modify existing', risk: 'Medium', category: 'Write' },
  DELETE: { label: 'Delete rows', short: 'permanently delete', risk: 'High', category: 'Write' },
  EXECUTE: { label: 'Run procedures', short: 'run stored procedures on', risk: 'Medium', category: 'Execute' },
  CREATE: { label: 'Create objects', short: 'create new tables and objects in', risk: 'High', category: 'Structure' },
  ALTER: { label: 'Change structure', short: 'change the structure of', risk: 'High', category: 'Structure' },
  DROP: { label: 'Drop objects', short: 'drop', risk: 'Critical', category: 'Structure' },
  ADMIN: { label: 'Full administration', short: 'fully administer', risk: 'Critical', category: 'Admin' },
};

export function privilegeRisk(privs: Privilege[]): Severity {
  const order: Severity[] = ['Low', 'Medium', 'High', 'Critical'];
  return privs.reduce<Severity>((acc, p) => (order.indexOf(PRIVILEGE_INFO[p].risk) > order.indexOf(acc) ? PRIVILEGE_INFO[p].risk : acc), 'Low');
}

/** The noun the explainer uses for the scope ("customer records", "everything in payroll"). */
export function scopeNoun(scope: Scope, dbs: DatabaseAsset[]): string {
  const db = dbs.find((d) => d.id === scope.databaseId);
  if (!db) return 'the selected data';
  if (!scope.schema) return `all data in ${db.name}`;
  const schema = db.schemas.find((s) => s.name === scope.schema);
  if (!scope.table) {
    const nouns = schema?.tables.map((t) => t.noun) ?? [];
    return nouns.length ? `${listJoin(nouns.slice(0, 3))}${nouns.length > 3 ? ' and more' : ''} in the ${scope.schema} schema` : `the ${scope.schema} schema`;
  }
  const table = schema?.tables.find((t) => t.name === scope.table);
  return table?.noun ?? scope.table;
}

/**
 * Example: GRANT SELECT, UPDATE ON public.customers →
 * "This user can view customer records and modify existing customer records.
 *  They cannot delete records or create new tables."
 */
export function explainPermission(privs: Privilege[], scope: Scope, dbs: DatabaseAsset[], subject = 'This user'): string {
  const noun = scopeNoun(scope, dbs);
  const db = dbs.find((d) => d.id === scope.databaseId);
  if (privs.includes('ADMIN')) {
    return `${subject} has full administrative control over ${noun}: they can read, change and delete any data, alter or drop objects, and manage other users' permissions. This is the highest level of access${db?.environment === 'Production' ? ' on a production system' : ''}.`;
  }
  const can: string[] = [];
  const has = (p: Privilege) => privs.includes(p);
  if (has('SELECT')) can.push(`view ${noun}`);
  if (has('INSERT')) can.push(`add new ${has('SELECT') ? 'entries' : noun}`);
  if (has('UPDATE')) can.push(`modify existing ${has('SELECT') || has('INSERT') ? 'entries' : noun}`);
  if (has('DELETE')) can.push(`permanently delete ${can.length ? 'entries' : noun}`);
  if (has('EXECUTE')) can.push('run stored procedures and functions');
  if (has('CREATE')) can.push('create new tables and objects');
  if (has('ALTER')) can.push('change the structure of existing tables');
  if (has('DROP')) can.push('drop tables entirely');

  const cannot: string[] = [];
  if (!has('SELECT')) cannot.push('read the data');
  if (!has('INSERT') && !has('UPDATE')) cannot.push('change any data');
  else if (!has('UPDATE')) cannot.push('modify existing entries');
  if (!has('DELETE')) cannot.push('delete records');
  if (!has('CREATE') && !has('ALTER') && !has('DROP')) cannot.push('create or change tables');

  let s = `${subject} can ${listJoin(can)}.`;
  if (cannot.length) s += ` They cannot ${listJoin(cannot, 'or')}.`;
  return s;
}

export function explainAccessDiff(d: AccessDiff, verb: 'grant' | 'revoke' | 'change', subject: string): string {
  // Clauses share the base-form verb so they read correctly after "This will …".
  const parts: string[] = [];
  const n = (k: number) => `${k} table${k === 1 ? '' : 's'}`;
  if (d.newTables.length) parts.push(`give ${subject} access to ${d.newTables.length} additional table${d.newTables.length === 1 ? '' : 's'}`);
  if (d.elevated.length) parts.push(`raise privileges on ${n(d.elevated.length)} already accessible`);
  if (d.removedTables.length) parts.push(`remove ${verb === 'grant' ? '' : `${subject}'s `}access to ${n(d.removedTables.length)}`);
  if (d.reduced.length) parts.push(`reduce privileges on ${n(d.reduced.length)}`);
  if (!parts.length) {
    return verb === 'revoke'
      ? `No effective change: ${subject} retains the same access through other inherited paths.`
      : `No effective change: ${subject} already holds this access through existing grants or inherited roles.`;
  }
  let s = `This will ${listJoin(parts)}.`;
  if (d.sensitiveGained.length) s += ` ${d.sensitiveGained.length} of the newly reachable table${d.sensitiveGained.length === 1 ? ' contains' : 's contain'} classified data (PII, financial or compensation).`;
  if (d.sensitiveLost.length && verb !== 'grant') s += ` Access to ${d.sensitiveLost.length} sensitive table${d.sensitiveLost.length === 1 ? '' : 's'} will be removed.`;
  return s;
}

export function privilegeSummary(privs: Privilege[]): string {
  const e = expandPrivileges(privs);
  if (privs.includes('ADMIN')) return 'Full administration';
  const cats = new Set(e.map((p) => PRIVILEGE_INFO[p].category));
  if (cats.size === 1 && cats.has('Read')) return 'Read-only';
  if (cats.has('Structure')) return 'Read, write & schema changes';
  if (cats.has('Write')) return cats.has('Read') ? 'Read & write' : 'Write-only';
  return listJoin(e.map((p) => PRIVILEGE_INFO[p].label));
}
