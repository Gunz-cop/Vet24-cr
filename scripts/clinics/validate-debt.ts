import { readDebtCatalog, readCommittedText, readGateContext, resolveCommit, singleMergeBase, isShallowRepository } from './debt-catalog.ts';
import { validateGate, DEBT_LEDGER_PATH, TERRITORY_LEDGER_PATH, type GateResult } from './data-debt.ts';

// No bootstrap, skip or override option: the mode is derived from committed state.
// Explicit base (main, not the stacked PR base). Output is always one JSON object.
const [baseRef,headRef='HEAD',...extra]=process.argv.slice(2);
let out: Partial<GateResult> & { base?: string; head?: string; expiringSoon?: string[] };
try {
  if(!baseRef || extra.length) throw new Error('Uso: npm run validate:clinics -- origin/main [HEAD]');
  if(isShallowRepository()) throw new Error('shallow_repository: usar checkout con fetch-depth: 0');
  const head=resolveCommit(headRef);
  const base=singleMergeBase(baseRef,head);
  const headDebt=readCommittedText(head,DEBT_LEDGER_PATH);
  const result=validateGate({
    baseDebt: readCommittedText(base,DEBT_LEDGER_PATH), headDebt,
    baseTerritory: readCommittedText(base,TERRITORY_LEDGER_PATH), headTerritory: readCommittedText(head,TERRITORY_LEDGER_PATH),
    baseRecords: readDebtCatalog(base).records, headRecords: readDebtCatalog(head).records,
    now: new Date(), context: readGateContext(base,head,headDebt),
  });
  // Warning only (H-09): entries that expire within 7 days block every PR once they lapse.
  const now=Date.now(), soon=7*86_400_000;
  let expiringSoon: string[]=[];
  try {
    const parsed=headDebt===null ? null : JSON.parse(headDebt) as { entries?: { slug: string; ruleId: string; expiresAt: string }[] };
    expiringSoon=(parsed?.entries ?? []).filter(e=>Date.parse(e.expiresAt)-now<soon).map(e=>`${e.slug}:${e.ruleId}@${e.expiresAt}`).sort();
  } catch { /* already reported by the gate */ }
  out={base,head,...result,expiringSoon};
} catch (error) {
  const message=String((error as Error)?.message ?? error).split('\n')[0].slice(0,300);
  out={mode:'invalid',errors:['gate_exception:'+message],waived:[],reviewed:[]};
}
console.log(JSON.stringify(out,null,2));
if(out.errors?.length) process.exitCode=1;
