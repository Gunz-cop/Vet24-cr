import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { planClinicFormat } from './clinic-format.ts';
import { inspectClinicDocument, catalogIdentityIssues, type Inspection } from './clinic-frontmatter.ts';

const ref = process.argv[2] ?? 'HEAD';
if (process.argv.length > 3 || ref.startsWith('-')) throw new Error('Uso: node scripts/clinics/plan-format.ts [ref]');
const inventory = JSON.parse(execFileSync(process.execPath,
  [fileURLToPath(new URL('./inventory-tree.mjs', import.meta.url)), ref, '--sha256'],
  { encoding: 'utf8' })) as { baselineCommit: string; clinicCount: number; records: { path: string; gitBlob: string }[] };
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const changes: { path: string; gitBlob: string; beforeSha256: string; afterSha256: string; fixes: string[] }[] = [];
const blocked: { path: string; reason: string }[] = [];
const before: Inspection[] = [], after: Inspection[] = [];
for (const record of inventory.records) {
  const bytes = execFileSync('git', ['cat-file', 'blob', record.gitBlob], { maxBuffer: 16 * 1024 * 1024 });
  const plan = planClinicFormat(record.path, bytes);
  before.push(inspectClinicDocument(record.path, bytes));
  if (plan.action === 'blocked') blocked.push({ path: record.path, reason: plan.reason });
  if (plan.action === 'normalize') changes.push({
    path: record.path, gitBlob: record.gitBlob, beforeSha256: sha(bytes),
    afterSha256: sha(plan.bytes), fixes: plan.fixes,
  });
  after.push(inspectClinicDocument(record.path, plan.action === 'normalize' ? plan.bytes : bytes));
}
function summarize(records: Inspection[]) {
  const issues = [...records.flatMap(r => r.issues), ...catalogIdentityIssues(records)];
  const byCode: Record<string, number> = {};
  for (const i of issues) byCode[i.code] = (byCode[i.code] ?? 0) + 1;
  return { parsedCount: records.filter(r => r.clinic).length, byCode };
}
const result = { schemaVersion: 1, scope: 'simulation-only-no-files-written',
  baselineCommit: inventory.baselineCommit, clinicCount: inventory.clinicCount,
  before: summarize(before), after: summarize(after), changes, blocked };
console.log(JSON.stringify(result, null, 2));
