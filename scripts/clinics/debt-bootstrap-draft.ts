import { readDebtCatalog } from './debt-catalog.ts';
import { waivableRules, debtBaselineSchema, canonicalLedger } from './data-debt.ts';

/* Prints (never writes) a canonical bootstrap ledger for human review. Every
 * value that needs a human decision is an explicit argument; nothing is invented.
 * The gate re-derives and checks the inventory, so this helper is a convenience,
 * not an authority. */
const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined; };
const ref = opt('ref'), owner = opt('owner'), createdAt = opt('created-at'), expiresAt = opt('expires-at'), reason = opt('reason'), reviewRef = opt('review-ref');
if (!ref || !owner || !createdAt || !expiresAt || !reason || !reviewRef || args.length !== 12) {
  throw new Error('Uso: node scripts/clinics/debt-bootstrap-draft.ts --ref <merge-base> --owner <login> --created-at <UTC s> --expires-at <UTC s> --reason <texto> --review-ref <URL issue/PR>');
}
const { commit, records } = readDebtCatalog(ref);
const allowed = new Set<string>(waivableRules);
const blocking = records.flatMap(r => r.errors.filter(x => !allowed.has(x)).map(x => r.slug + ':' + x));
if (blocking.length) throw new Error('El catálogo tiene errores no eximibles; el bootstrap no puede cubrirlos: ' + blocking.join(', '));
const entries = records.flatMap(r => r.errors.filter(x => allowed.has(x)).map(ruleId => ({
  slug: r.slug, ruleId, recordSha256: r.recordSha256, reason, owner, createdAt, expiresAt, reviewRef,
}))).sort((a, b) => { const x = a.slug + ':' + a.ruleId, y = b.slug + ':' + b.ruleId; return x < y ? -1 : x > y ? 1 : 0; });
const ledger = debtBaselineSchema.parse({ schemaVersion: 1, baselineCommit: commit, generatedAt: createdAt, entries });
process.stdout.write(canonicalLedger(ledger));
