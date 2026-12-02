import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectClinicDocument, catalogIdentityIssues } from './clinic-frontmatter.ts';

type TreeRecord = { path: string; fileSlug: string; gitBlob: string; bytes: number; rawSha256: string; recordSha256: string };
const inventoryScript = fileURLToPath(new URL('./inventory-tree.mjs', import.meta.url));
const ref = process.argv[2] ?? 'HEAD';
if (process.argv.length > 3 || ref.startsWith('-')) throw new Error('Uso: npm run audit:clinics -- [ref]');
const inventory = JSON.parse(execFileSync(process.execPath, [inventoryScript, ref, '--sha256'], { encoding: 'utf8' })) as {
  baselineCommit: string; clinicCount: number; evidenceCount: number; records: TreeRecord[];
};
const inspected = inventory.records.map(record => {
  const bytes = execFileSync('git', ['cat-file', 'blob', record.gitBlob], { maxBuffer: 16 * 1024 * 1024 });
  return inspectClinicDocument(record.path, bytes);
});
const issues = [...inspected.flatMap(record => record.issues), ...catalogIdentityIssues(inspected)];
const byCode: Record<string, number> = {};
for (const issue of issues) byCode[issue.code] = (byCode[issue.code] ?? 0) + 1;
const parsed = inspected.flatMap(record => record.clinic ? [record.clinic] : []);
console.log(JSON.stringify({
  schemaVersion: 1, scope: 'read-only-legacy-audit-not-a-publication-gate',
  baselineCommit: inventory.baselineCommit, clinicCount: inventory.clinicCount,
  evidenceCount: inventory.evidenceCount, parsedCount: parsed.length,
  coverage: {
    missingFacebook: parsed.filter(c => !c.facebook).length,
    missingInstagram: parsed.filter(c => !c.instagram).length,
    missingBothSocial: parsed.filter(c => !c.facebook && !c.instagram).length,
    missingWebAndSocial: parsed.filter(c => !c.web && !c.facebook && !c.instagram).length,
    historicalEmergencyFlag: parsed.filter(c => c.emergencias24h).length,
    structuredSchedule: parsed.filter(c => c.schedule_v1).length,
  },
  errorCount: issues.filter(i => i.severity === 'error').length,
  warningCount: issues.filter(i => i.severity === 'warning').length,
  byCode, records: inventory.records, issues,
}, null, 2));
// Deliberately report-only. The future debt-aware gate is a separate command, never a switch here.
