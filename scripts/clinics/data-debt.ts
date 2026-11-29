import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const utc = z.iso.datetime({ precision: undefined });
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
// Only this narrow family can be proposed for debt at this stage. Structural,
// identity, unsafe URL, coordinate and evidence errors are never exempted.
export const waivableRules = ['legacy_url:web', 'legacy_url:facebook', 'legacy_url:instagram'] as const;
const rule = z.enum(waivableRules);
const reviewRef = z.string().regex(/^https:\/\/github\.com\/Gunz-cop\/Vet24-cr\/(?:pull|issues)\/[1-9][0-9]*$/);
export const debtEntrySchema = z.strictObject({
  slug, ruleId: rule, recordSha256: sha256,
  reason: z.string().trim().min(1).max(500),
  owner: z.string().regex(/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/),
  createdAt: utc, expiresAt: utc, reviewRef,
}).superRefine((e, ctx) => {
  const duration = Date.parse(e.expiresAt) - Date.parse(e.createdAt);
  if (!(duration > 0 && duration <= 30 * 86_400_000)) {
    ctx.addIssue({code:'custom', path:['expiresAt'], message:'Vigencia positiva de máximo 30 días'});
  }
});
export type DebtEntry = z.output<typeof debtEntrySchema>;
const key = (e: {slug: string; ruleId: string}) => e.slug + ':' + e.ruleId;
export const debtBaselineSchema = z.strictObject({
  schemaVersion: z.literal(1),
  baselineCommit: z.string().regex(/^[a-f0-9]{40}$/),
  generatedAt: utc,
  entries: z.array(debtEntrySchema),
}).superRefine((b, ctx) => {
  for (let i=0; i<b.entries.length; i++) {
    if (i && key(b.entries[i-1]) >= key(b.entries[i])) {
      ctx.addIssue({code:'custom', path:['entries',i], message:'Entradas únicas ordenadas por slug y regla'});
    }
    if (Date.parse(b.entries[i].createdAt) > Date.parse(b.generatedAt)) {
      ctx.addIssue({code:'custom', path:['entries',i,'createdAt'], message:'Creación posterior al baseline'});
    }
  }
});
export type DebtBaseline = z.output<typeof debtBaselineSchema>;
export type DebtRecord = { slug: string; recordSha256: string; gitBlob: string; path: string; errors: readonly string[] };
export type DebtResult = { errors: string[]; waived: string[] };
/** The normal gate cannot bootstrap a missing baseline. Entries may only be removed,
 * never edited, even when a change would shorten their lifetime. All records come
 * from committed Git trees, not browser inputs or a mutable working tree. */
export function validateDebt(baseInput: unknown, headInput: unknown,
  baseRecords: readonly DebtRecord[], headRecords: readonly DebtRecord[], now: Date): DebtResult {
  const errors: string[] = [], waived: string[] = [];
  const base = debtBaselineSchema.safeParse(baseInput);
  const head = debtBaselineSchema.safeParse(headInput);
  if (!base.success || !head.success) return { errors:['invalid_or_missing_baseline'], waived };
  const at = now.getTime();
  if (!Number.isFinite(at)) return { errors:['invalid_clock'], waived };
  if (base.data.baselineCommit !== head.data.baselineCommit || base.data.generatedAt !== head.data.generatedAt) errors.push('baseline_metadata_changed');
  if (Date.parse(head.data.generatedAt) > at) errors.push('future_baseline');
  const prev = new Map(base.data.entries.map(e => [key(e),e]));
  const oldRecords = new Map(baseRecords.map(r=>[r.slug,r]));
  const records = new Map(headRecords.map(r=>[r.slug,r]));
  if (oldRecords.size!==baseRecords.length || records.size!==headRecords.length) errors.push('duplicate_record');
  const permitted = new Map<string,DebtEntry>();
  for (const e of head.data.entries) {
    const k=key(e), old=prev.get(k), before=oldRecords.get(e.slug), after=records.get(e.slug);
    if (!old || !isDeepStrictEqual(e,old)) { errors.push('new_or_changed_debt:'+k); continue; }
    if (Date.parse(e.createdAt)>at || Date.parse(e.expiresAt)<=at) { errors.push('expired_or_future_debt:'+k); continue; }
    if (!before || !after || before.path!==after.path || before.gitBlob!==after.gitBlob ||
        before.recordSha256!==e.recordSha256 || after.recordSha256!==e.recordSha256) {
      errors.push('changed_or_missing_record:'+k); continue;
    }
    if (!before.errors.includes(e.ruleId) || !after.errors.includes(e.ruleId)) {
      errors.push('stale_or_unfounded_debt:'+k); continue;
    }
    permitted.set(k,e);
  }
  for (const r of headRecords) for (const ruleId of new Set(r.errors)) {
    const k=key({slug:r.slug,ruleId});
    if (permitted.has(k)) waived.push(k); else errors.push('unwaived:'+k);
  }
  return {errors:errors.sort(),waived:waived.sort()};
}
