import { readDebtCatalog } from './debt-catalog.ts';
import { waivableRules } from './data-debt.ts';
const [ref='HEAD',...extra]=process.argv.slice(2);
if(extra.length) throw new Error('Uso: npm run audit:debt -- [ref]');
const {commit,records}=readDebtCatalog(ref);
const allowed=new Set<string>(waivableRules);
const candidates=records.flatMap(r=>r.errors.filter(x=>allowed.has(x)).map(ruleId=>({
  slug:r.slug,ruleId,recordSha256:r.recordSha256
}))).sort((a,b)=>{const x=a.slug+':'+a.ruleId,y=b.slug+':'+b.ruleId;return x<y?-1:x>y?1:0;});
const blocking=records.flatMap(r=>r.errors.filter(x=>!allowed.has(x)).map(ruleId=>({slug:r.slug,ruleId})));
console.log(JSON.stringify({scope:'review-candidates-only-not-a-baseline',baselineCommit:commit,
 clinicCount:records.length,affectedCount:records.filter(r=>r.errors.length).length,
 candidateCount:candidates.length,blockingCount:blocking.length,candidates,blocking},null,2));
// This is NOT a bootstrap or gate bypass. No owner, timestamps, reason or reviewRef
// are fabricated; the dedicated review must decide whether to accept any entry.
