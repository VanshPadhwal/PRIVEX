// Engine adapters: PRIVEX normalises permissions into one governance model,
// while preserving the native concepts and syntax of each database engine.
// These statements are DISPLAYED only — PRIVEX never executes them.

import type { DatabaseAsset, DatabaseEngine, Privilege, Scope } from '../types';

export interface EngineProfile {
  engine: DatabaseEngine;
  principal: string;
  hierarchy: [string, string, string, string];
  roleConcept: string;
  adminConcept: string;
  notes: string;
  accent: string;
}

export const ENGINE_PROFILES: Record<DatabaseEngine, EngineProfile> = {
  PostgreSQL: {
    engine: 'PostgreSQL',
    principal: 'Role (LOGIN roles act as users)',
    hierarchy: ['Database', 'Schema', 'Table', 'Column'],
    roleConcept: 'Roles are nestable via GRANT role TO role; members INHERIT by default.',
    adminConcept: 'SUPERUSER attribute or ownership; ALL PRIVILEGES on objects.',
    notes: 'Default privileges (ALTER DEFAULT PRIVILEGES) govern future tables.',
    accent: '#336791',
  },
  MySQL: {
    engine: 'MySQL',
    principal: "Account ('user'@'host')",
    hierarchy: ['Server', 'Database', 'Table', 'Column'],
    roleConcept: 'Roles (8.0+) must be activated with SET ROLE or mandatory_roles.',
    adminConcept: 'ALL PRIVILEGES … WITH GRANT OPTION, SUPER / SYSTEM_USER.',
    notes: 'A MySQL "database" is equivalent to a schema; PRIVEX maps it to the schema level.',
    accent: '#00758F',
  },
  'SQL Server': {
    engine: 'SQL Server',
    principal: 'Login (server) mapped to Database User',
    hierarchy: ['Database', 'Schema', 'Object', 'Column'],
    roleConcept: 'Fixed roles (db_datareader, db_owner) and user-defined database roles.',
    adminConcept: 'db_owner database role or sysadmin server role.',
    notes: 'Securables use OBJECT:: and SCHEMA:: prefixes; DENY overrides GRANT.',
    accent: '#CC2927',
  },
  Oracle: {
    engine: 'Oracle',
    principal: 'User (each user owns a schema)',
    hierarchy: ['Database (PDB)', 'Schema', 'Table', 'Column'],
    roleConcept: 'Roles bundle system and object privileges; may be password-protected.',
    adminConcept: 'DBA role or ANY system privileges (e.g. SELECT ANY TABLE).',
    notes: 'Oracle 19c has no schema-wide object grants — PRIVEX expands them to per-table grants.',
    accent: '#C74634',
  },
  MongoDB: {
    engine: 'MongoDB',
    principal: 'User (authenticated against an auth database)',
    hierarchy: ['Cluster', 'Database', 'Collection', 'Field'],
    roleConcept: 'Built-in roles (read, readWrite, dbAdmin, dbOwner) or custom roles with actions.',
    adminConcept: 'dbOwner / root built-in roles.',
    notes: 'Collection-level access requires a custom role with privilege actions (find, insert, update, remove).',
    accent: '#47A248',
  },
};

const MONGO_ACTIONS: Record<Privilege, string[]> = {
  SELECT: ['find'],
  INSERT: ['insert'],
  UPDATE: ['update'],
  DELETE: ['remove'],
  EXECUTE: ['killCursors'],
  CREATE: ['createCollection', 'createIndex'],
  ALTER: ['collMod'],
  DROP: ['dropCollection'],
  ADMIN: ['dbAdmin'],
};

function ident(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

/** Native statement(s) an administrator would run to realise this grant. */
export function nativeGrant(db: DatabaseAsset, privs: Privilege[], scope: Scope, principal: string, revoke = false): string {
  const user = ident(principal);
  const p = privs.filter((x) => x !== 'ADMIN');
  const isAdmin = privs.includes('ADMIN');
  const verb = revoke ? 'REVOKE' : 'GRANT';
  const prep = revoke ? 'FROM' : 'TO';
  switch (db.engine) {
    case 'PostgreSQL': {
      if (isAdmin) return revoke ? `REVOKE ALL PRIVILEGES ON DATABASE ${ident(db.name)} FROM ${user};` : `GRANT ALL PRIVILEGES ON DATABASE ${ident(db.name)} TO ${user};\nGRANT pg_write_all_data, pg_read_all_data TO ${user};`;
      const priv = p.map((x) => (x === 'ALTER' || x === 'DROP' ? 'TRIGGER' : x === 'CREATE' ? 'CREATE' : x)).filter((v, i, a) => a.indexOf(v) === i);
      if (!scope.schema) {
        const lines = [`${verb} ${priv.filter((x) => x !== 'CREATE').join(', ') || 'SELECT'} ON ALL TABLES IN SCHEMA ${db.schemas.map((s) => s.name).join(', ')} ${prep} ${user};`];
        if (p.includes('CREATE')) lines.push(`${verb} CREATE ON DATABASE ${ident(db.name)} ${prep} ${user};`);
        return lines.join('\n');
      }
      if (!scope.table) {
        const lines = [];
        const dml = priv.filter((x) => x !== 'CREATE');
        if (dml.length) lines.push(`${verb} ${dml.join(', ')} ON ALL TABLES IN SCHEMA ${scope.schema} ${prep} ${user};`);
        if (p.includes('CREATE')) lines.push(`${verb} CREATE ON SCHEMA ${scope.schema} ${prep} ${user};`);
        return lines.join('\n');
      }
      return `${verb} ${priv.join(', ')} ON ${scope.schema}.${scope.table} ${prep} ${user};`;
    }
    case 'MySQL': {
      const target = !scope.schema ? '*.*' : !scope.table ? `${scope.schema}.*` : `${scope.schema}.${scope.table}`;
      if (isAdmin) return `${verb} ALL PRIVILEGES ON ${target} ${prep} '${user}'@'%'${revoke ? '' : ' WITH GRANT OPTION'};`;
      return `${verb} ${p.join(', ')} ON ${target} ${prep} '${user}'@'%';`;
    }
    case 'SQL Server': {
      if (isAdmin) return revoke ? `ALTER ROLE db_owner DROP MEMBER [${user}];` : `ALTER ROLE db_owner ADD MEMBER [${user}];`;
      if (!scope.schema) {
        const lines: string[] = [];
        if (p.includes('SELECT')) lines.push(`ALTER ROLE db_datareader ${revoke ? 'DROP' : 'ADD'} MEMBER [${user}];`);
        if (p.some((x) => ['INSERT', 'UPDATE', 'DELETE'].includes(x))) lines.push(`ALTER ROLE db_datawriter ${revoke ? 'DROP' : 'ADD'} MEMBER [${user}];`);
        if (p.some((x) => ['CREATE', 'ALTER', 'DROP'].includes(x))) lines.push(`ALTER ROLE db_ddladmin ${revoke ? 'DROP' : 'ADD'} MEMBER [${user}];`);
        return lines.join('\n');
      }
      const securable = scope.table ? `OBJECT::${scope.schema}.${scope.table}` : `SCHEMA::${scope.schema}`;
      const priv = p.map((x) => (x === 'CREATE' ? 'CREATE TABLE' : x === 'DROP' ? 'CONTROL' : x));
      return `${verb} ${priv.join(', ')} ON ${securable} ${prep} [${user}];`;
    }
    case 'Oracle': {
      const u = user.toUpperCase();
      if (isAdmin) return `${verb} DBA ${prep} ${u};`;
      const objPriv = p.filter((x) => ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'EXECUTE', 'ALTER'].includes(x));
      const lines: string[] = [];
      const schemas = scope.schema ? db.schemas.filter((s) => s.name === scope.schema) : db.schemas;
      for (const s of schemas) for (const t of s.tables) if (!scope.table || t.name === scope.table) lines.push(`${verb} ${objPriv.join(', ')} ON ${s.name}.${t.name} ${prep} ${u};`);
      if (p.includes('CREATE')) lines.push(`${verb} CREATE ANY TABLE ${prep} ${u};`);
      if (p.includes('DROP')) lines.push(`${verb} DROP ANY TABLE ${prep} ${u};`);
      return lines.join('\n');
    }
    case 'MongoDB': {
      if (isAdmin) return `db.getSiblingDB("admin").${revoke ? 'revokeRolesFromUser' : 'grantRolesToUser'}("${user}", [{ role: "dbOwner", db: "${scope.schema ?? db.schemas[0]?.name}" }])`;
      const dbName = scope.schema ?? db.schemas[0]?.name ?? 'admin';
      if (!scope.table) {
        const builtIn = p.some((x) => ['CREATE', 'ALTER', 'DROP'].includes(x)) ? 'dbAdmin' : p.some((x) => ['INSERT', 'UPDATE', 'DELETE'].includes(x)) ? 'readWrite' : 'read';
        return `db.getSiblingDB("admin").${revoke ? 'revokeRolesFromUser' : 'grantRolesToUser'}("${user}", [{ role: "${builtIn}", db: "${dbName}" }])`;
      }
      const actions = [...new Set(p.flatMap((x) => MONGO_ACTIONS[x]))];
      const roleName = `${scope.table}_${p.map((x) => x.toLowerCase()).join('_')}`;
      if (revoke) return `db.getSiblingDB("admin").revokeRolesFromUser("${user}", [{ role: "${roleName}", db: "admin" }])`;
      return `db.getSiblingDB("admin").createRole({\n  role: "${roleName}",\n  privileges: [{ resource: { db: "${dbName}", collection: "${scope.table}" }, actions: ${JSON.stringify(actions)} }],\n  roles: []\n})\ndb.getSiblingDB("admin").grantRolesToUser("${user}", [{ role: "${roleName}", db: "admin" }])`;
    }
  }
}

/** Engine-native equivalent name for a normalised privilege. */
export function nativePrivilegeName(engine: DatabaseEngine, p: Privilege): string {
  if (engine === 'MongoDB') return MONGO_ACTIONS[p].join(', ');
  if (p === 'ADMIN') return engine === 'Oracle' ? 'DBA role' : engine === 'SQL Server' ? 'db_owner' : engine === 'MySQL' ? 'ALL PRIVILEGES WITH GRANT OPTION' : 'ALL PRIVILEGES + owner';
  if (engine === 'SQL Server' && p === 'CREATE') return 'CREATE TABLE';
  if (engine === 'Oracle' && p === 'CREATE') return 'CREATE ANY TABLE';
  if (engine === 'PostgreSQL' && (p === 'ALTER' || p === 'DROP')) return 'owner-only (via ownership)';
  return p;
}

export function hierarchyLabels(engine: DatabaseEngine) {
  const h = ENGINE_PROFILES[engine].hierarchy;
  return { database: h[0], schema: h[1], table: h[2], column: h[3] };
}
