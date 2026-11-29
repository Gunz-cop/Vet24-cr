import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectClinicDocument, catalogIdentityIssues, type ClinicIssue, type Inspection } from './clinic-frontmatter.ts';
import { normalizeClinicLink, type ClinicLinkField } from '../../src/lib/clinic-links.ts';
import { DEBT_LEDGER_PATH, TERRITORY_LEDGER_PATH, codeownersFor, type DebtRecord, type GateContext } from './data-debt.ts';

export const CODEOWNERS_PATH = '.github/CODEOWNERS';
export function git(...args: string[]): string {
  return execFileSync('git', args, { encoding:'utf8', maxBuffer:16*1024*1024, stdio:['ignore','pipe','pipe'] });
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
      coordinates: ins.clinic ? {latitude:ins.clinic.latitude,longitude:ins.clinic.longitude} : null,
      errors:[...new Set(issues.filter(x=>x.severity==='error').map(x=>debtRuleFor(x,ins)))].sort()};
  })};
}
/** Exact committed bytes of a regular file, or null when absent. Never the working tree. */
export function readCommittedText(commit: string, path: string): string | null {
  const c=resolveCommit(commit);
  const tree=git('ls-tree',c,'--',path).trim();
  if(!tree) return null;
  const m=/^100644 blob ([a-f0-9]{40})\t(.+)$/.exec(tree);
  if(!m || m[2]!==path) throw new Error('Archivo no regular: '+path);
  return git('cat-file','blob',m[1]);
}
/** Back-compat helper for callers that only need the parsed debt ledger. */
export function readCommittedBaseline(commit: string): unknown {
  const text=readCommittedText(commit,DEBT_LEDGER_PATH);
  return text===null ? null : JSON.parse(text);
}
export function isShallowRepository(): boolean {
  return git('rev-parse','--is-shallow-repository').trim()==='true';
}
function isAncestor(a: string, b: string): boolean {
  try { git('merge-base','--is-ancestor',a,b); return true; } catch { return false; }
}
/** Everything the pure gate needs from Git, read from committed objects only. */
export function readGateContext(mergeBase: string, head: string, headDebt: string | null): GateContext {
  let baselineCommitIsAncestor=false;
  try {
    const parsed=headDebt===null ? null : JSON.parse(headDebt) as { baselineCommit?: unknown };
    if(typeof parsed?.baselineCommit==='string' && /^[a-f0-9]{40}$/.test(parsed.baselineCommit)) {
      baselineCommitIsAncestor=isAncestor(resolveCommit(parsed.baselineCommit),mergeBase);
    }
  } catch { baselineCommitIsAncestor=false; }
  const codeowners=readCommittedText(mergeBase,CODEOWNERS_PATH);
  return {
    mergeBase,
    changedPaths: git('diff','--name-only','--no-renames','-z',mergeBase,head).split('\0').filter(Boolean).sort(),
    ledgerInBaseHistory: git('log','--format=%H','-1',mergeBase,'--',DEBT_LEDGER_PATH).trim()!=='',
    baselineCommitIsAncestor,
    debtOwners: codeownersFor(codeowners,DEBT_LEDGER_PATH),
    territoryOwners: codeownersFor(codeowners,TERRITORY_LEDGER_PATH),
  };
}
