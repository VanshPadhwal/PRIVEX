// Exports the frontend demo seed (createSeedState) as JSON for the backend demo loader.
// Usage: npm run export-seed   → backend/app/seed/demo_seed.json
// The loader shifts every timestamp by (load time − exportedAt) so the demo stays "current".
import { writeFileSync } from 'node:fs';
import { createSeedState } from '../src/data/mock/seed';

const state = createSeedState();
const out = {
  exportedAt: new Date().toISOString(),
  note: 'Demo data exported from src/data/mock/seed.ts. Fictional organisation; usage telemetry is synthetic.',
  state,
};
writeFileSync('backend/app/seed/demo_seed.json', JSON.stringify(out, null, 1));
console.log(`exported ${state.employees.length} employees, ${state.databases.length} databases, ${state.assignments.length} grants, ${state.findings.length} findings, ${state.audit.length} audit events`);
