import { readDebtCatalog, readCommittedBaseline, resolveCommit, singleMergeBase, git } from './debt-catalog.ts';
import { debtBaselineSchema, validateDebt } from './data-debt.ts';

// No bootstrap or skip option. Explicit base (main, not the stacked PR base).
const [baseRef,headRef='HEAD',...extra]=process.argv.slice(2);
if(!baseRef || extra.length) throw new Error('Uso: npm run validate:clinics -- origin/main [HEAD]');
const head=resolveCommit(headRef);
const base=singleMergeBase(baseRef,head);
const b=readCommittedBaseline(base);
const h=readCommittedBaseline(head);
const parsed=debtBaselineSchema.safeParse(h);
if(parsed.success) {
  const origin=resolveCommit(parsed.data.baselineCommit);
  // An accepted baseline points at a historical ancestor, not a random commit.
  git('merge-base','--is-ancestor',origin,base);
}
const result=validateDebt(b,h,readDebtCatalog(base).records,readDebtCatalog(head).records,new Date());
console.log(JSON.stringify({base,head,...result},null,2));
if(result.errors.length) process.exitCode=1;
