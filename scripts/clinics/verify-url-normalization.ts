import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolveCommit, readCommittedText, readDebtCatalog } from './debt-catalog.ts';

const sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
const node=(name:string,...args:string[])=>JSON.parse(execFileSync(process.execPath,[fileURLToPath(new URL(name,import.meta.url)),...args],{encoding:'utf8',maxBuffer:16*1024*1024}));
type RecordEntry={path:string;gitBlob:string;rawSha256:string};
type Inventory={baselineCommit:string;records:RecordEntry[];evidence:RecordEntry[]};
type PlanEntry={path:string;gitBlob:string;beforeSha256:string;afterSha256:string;fields:string[]};
type Plan={commit:string;blocked:number;normalizable:number;pageHrefUnchanged:number;shortenedHrefUnchanged:number;displayTextChanged:number;plans:PlanEntry[];deferred:{slug:string;field:string;reason:string}[]};

/** Independent read-only comparison against a freshly recomputed plan. No
 * caller-provided hashes, no worktree writes and no calls to external services.
 * Scope: clinic and sidecar bytes, committed Linkzip cache, planned error count.
 * This is NOT a verifier of all unrelated repository changes or of live URLs. */
export function verifyUrlNormalization(baseRef:string,headRef:string){
 const base=resolveCommit(baseRef),head=resolveCommit(headRef);
 const plan=node('./plan-url-normalization.ts',base,'--page-preserving','--exclude-gocha') as Plan;
 const before=node('./inventory-tree.mjs',base,'--sha256') as Inventory;
 const after=node('./inventory-tree.mjs',head,'--sha256') as Inventory;
 const errors:string[]=[];
 if(plan.commit!==base||before.baselineCommit!==base||after.baselineCommit!==head)errors.push('snapshot_mismatch');
 if(plan.blocked||plan.normalizable!==plan.pageHrefUnchanged||plan.normalizable!==plan.shortenedHrefUnchanged||plan.displayTextChanged)errors.push('plan_not_equivalent');
 const planned=new Map(plan.plans.map(p=>[p.path,p]));
 if(planned.size!==plan.plans.length||plan.plans.reduce((n,p)=>n+p.fields.length,0)!==plan.normalizable)errors.push('plan_count_mismatch');
 const old=new Map(before.records.map(r=>[r.path,r]));
 const next=new Map(after.records.map(r=>[r.path,r]));
 if(old.size!==before.records.length||next.size!==after.records.length||old.size!==next.size)errors.push('catalog_size_changed');
 for(const [path,r] of old){
  const n=next.get(path),p=planned.get(path);
  if(!n){errors.push('missing_record:'+path);continue;}
  if(p){
   if(p.gitBlob!==r.gitBlob||p.beforeSha256!==r.rawSha256||p.afterSha256!==n.rawSha256||r.gitBlob===n.gitBlob)errors.push('planned_bytes_mismatch:'+path);
  }else if(r.gitBlob!==n.gitBlob||r.rawSha256!==n.rawSha256)errors.push('unplanned_record_change:'+path);
 }
 for(const path of planned.keys())if(!old.has(path))errors.push('unknown_planned_record:'+path);
 for(const path of next.keys())if(!old.has(path))errors.push('unexpected_record:'+path);
 if(JSON.stringify(before.evidence)!==JSON.stringify(after.evidence))errors.push('sidecars_changed');
 const oldCache=readCommittedText(base,'src/linkzip-cache.json'),newCache=readCommittedText(head,'src/linkzip-cache.json');
 if(oldCache===null||newCache!==oldCache)errors.push('linkzip_cache_changed');
 // Reparse the entire committed target, independently of the hash comparison.
 const debt=readDebtCatalog(head).records.flatMap(r=>r.errors.map(rule=>r.slug+':'+rule)).sort();
 const expected=plan.deferred.map(d=>d.slug+':legacy_url:'+d.field).sort();
 if(JSON.stringify(debt)!==JSON.stringify(expected))errors.push('remaining_debt_mismatch');
 return {scope:'committed-url-normalization-verification-only',base,head,
  plannedRecords:plan.plans.length,plannedUrls:plan.normalizable,deferred:plan.deferred,
  cacheSha256:oldCache===null?null:sha(Buffer.from(oldCache,'utf8')),remainingErrors:debt.length,errors:errors.sort()};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [base,head,...extra]=process.argv.slice(2);
 if(!base||!head||extra.length)throw Error('Uso: node scripts/clinics/verify-url-normalization.ts <base> <head>');
 const out=verifyUrlNormalization(base,head);console.log(JSON.stringify(out,null,2));if(out.errors.length)process.exitCode=1;
}
