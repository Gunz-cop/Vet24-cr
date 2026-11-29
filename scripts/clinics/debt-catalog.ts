import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectClinicDocument, catalogIdentityIssues, type ClinicIssue, type Inspection } from './clinic-frontmatter.ts';
import { normalizeClinicLink, type ClinicLinkField } from '../../src/lib/clinic-links.ts';
import type { DebtRecord } from './data-debt.ts';

export function git(...args: string[]): string {
  return execFileSync('git', args, { encoding:'utf8', maxBuffer:16*1024*1024 });
}
export function resolveCommit(ref: string): string {
  if (!ref || ref.startsWith('-')) throw new Error('Ref inválida');
  return git('rev-parse','--verify','--end-of-options',ref+'^{commit}').trim();
}
export function singleMergeBase(base: string, head: string): string {
  const bases=git('merge-base','--all',resolveCommit(base),resolveCommit(head)).trim().split('\n');
  if(bases.length!==1 || !/^[a-f0-9]{40}$/.test(bases[0])) throw new Error('Merge-base ambiguo');
  return bases[0];
}
const socialFields=['web','facebook','instagram'];
/** Split the existing diagnostic into a waivable *format* rule or a
 * non-waivable error. Successful syntactic normalization is not verification. */
export function debtRuleFor(issue: ClinicIssue, inspection: Inspection): string {
  if(issue.code==='invalid_or_legacy_url' && socialFields.includes(issue.field)) {
    const field=issue.field as ClinicLinkField;
    const value=inspection.clinic?.[field];
    return (normalizeClinicLink(field,value) ? 'legacy_url:' : 'unsafe_or_invalid_url:')+field;
  }
  return issue.code+':'+issue.field;
}
export function readDebtCatalog(ref: string): { commit: string; records: DebtRecord[] } {
  const commit=resolveCommit(ref);
  const inventory=JSON.parse(execFileSync(process.execPath,[
    fileURLToPath(new URL('./inventory-tree.mjs',import.meta.url)),commit,'--sha256'
  ],{encoding:'utf8',maxBuffer:16*1024*1024})) as {
    records:{path:string;fileSlug:string;gitBlob:string;recordSha256:string}[];
  };
  const inspected=inventory.records.map(r=>inspectClinicDocument(r.path,
    execFileSync('git',['cat-file','blob',r.gitBlob],{maxBuffer:16*1024*1024})));
  const identity=catalogIdentityIssues(inspected);
  return {commit,records:inventory.records.map((r,i)=>{
    const ins=inspected[i];
    const issues=[...ins.issues,...identity.filter(x=>x.path===r.path)];
    return {slug:r.fileSlug,path:r.path,gitBlob:r.gitBlob,recordSha256:r.recordSha256,
      errors:[...new Set(issues.filter(x=>x.severity==='error').map(x=>debtRuleFor(x,ins)))].sort()};
  })};
}
export function readCommittedBaseline(commit: string): unknown {
  const path='docs/admin/data-debt.json';
  const tree=git('ls-tree',resolveCommit(commit),'--',path).trim();
  if(!tree) return null;
  if(!/^100644 blob [a-f0-9]{40}\tdocs\/admin\/data-debt\.json$/.test(tree)) throw new Error('Baseline no regular');
  return JSON.parse(git('show',resolveCommit(commit)+':'+path));
}
