import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';

/* Pure debt and territorial-review gate (#28 §12.7, §3.2). No Git, network,
 * filesystem or implicit clock: the CLI gathers committed objects and context.
 * Decisions: docs/admin/deuda/ADR-001-gate-deuda.md. */

export const DEBT_LEDGER_PATH = 'docs/admin/data-debt.json';
export const TERRITORY_LEDGER_PATH = 'docs/admin/territory-reviews.json';
export const TERRITORY_RULE = 'territory_review:coordinates';
/** Only normalizable legacy URL syntax may become debt. Structural, identity,
 * unsafe URL, coordinate and evidence errors are never exempted. */
export const waivableRules = ['legacy_url:web', 'legacy_url:facebook', 'legacy_url:instagram'] as const;
const MAX_DEBT_MS = 30 * 86_400_000;

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const commitSha = z.string().regex(/^[a-f0-9]{40}$/);
/** UTC to the exact second, calendar-valid (no sub-second truncation, no 02-30). */
const utcSecond = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, 'UTC con precisión de segundos')
  .refine(v => { const t = Date.parse(v); return Number.isFinite(t) && new Date(t).toISOString() === v.replace('Z', '.000Z'); }, 'Fecha inexistente');
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
/** GitHub login: alphanumerics and single inner hyphens, 1–39 chars. */
const githubLogin = z.string().regex(/^(?=.{1,39}$)[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/);
const reviewRef = z.string().regex(/^https:\/\/github\.com\/Gunz-cop\/Vet24-cr\/(?:pull|issues)\/[1-9][0-9]*$/);
/** One public line: no control characters, e-mail or phone-like digit runs. */
const publicReason = z.string().min(1).max(500)
  .refine(s => s === s.trim(), 'Sin espacios en los extremos')
  .refine(s => !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(s), 'Una sola línea sin caracteres de control')
  .refine(s => !/@/.test(s), 'Sin correos ni menciones')
  .refine(s => !/\d(?:[\s.\-()]*\d){6,}/.test(s), 'Sin números de 7 o más dígitos');

export const debtEntrySchema = z.strictObject({
  slug, ruleId: z.enum(waivableRules), recordSha256: sha256, reason: publicReason,
  owner: githubLogin, createdAt: utcSecond, expiresAt: utcSecond, reviewRef,
}).superRefine((e, ctx) => {
  const duration = Date.parse(e.expiresAt) - Date.parse(e.createdAt);
  if (!(duration > 0 && duration <= MAX_DEBT_MS)) ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'Vigencia positiva de máximo 30 días' });
});
export type DebtEntry = z.output<typeof debtEntrySchema>;
const key = (e: { slug: string; ruleId: string }) => e.slug + ':' + e.ruleId;
const sortedUnique = (keys: string[], ctx: z.RefinementCtx) => keys.forEach((k, i) => {
  if (i && keys[i - 1] >= k) ctx.addIssue({ code: 'custom', path: ['entries', i], message: 'Entradas únicas ordenadas' });
});
export const debtBaselineSchema = z.strictObject({
  schemaVersion: z.literal(1), baselineCommit: commitSha, generatedAt: utcSecond, entries: z.array(debtEntrySchema),
}).superRefine((b, ctx) => {
  sortedUnique(b.entries.map(key), ctx);
  b.entries.forEach((e, i) => {
    if (Date.parse(e.createdAt) > Date.parse(b.generatedAt)) ctx.addIssue({ code: 'custom', path: ['entries', i, 'createdAt'], message: 'Creación posterior al baseline' });
  });
});
export type DebtBaseline = z.output<typeof debtBaselineSchema>;

/** Human territorial review (§3.2): pinned to the exact coordinates, never expiring,
 * never a debt. Moving the pin invalidates it. Added only under CODEOWNERS review. */
export const territoryEntrySchema = z.strictObject({
  slug, latitude: z.number(), longitude: z.number(),
  decision: z.literal('verified_outside_reference_box'), reason: publicReason,
  owner: githubLogin, reviewedAt: utcSecond, reviewRef,
});
export const territoryLedgerSchema = z.strictObject({ schemaVersion: z.literal(1), entries: z.array(territoryEntrySchema) })
  .superRefine((l, ctx) => sortedUnique(l.entries.map(e => e.slug), ctx));
export type TerritoryLedger = z.output<typeof territoryLedgerSchema>;

export type LedgerParse<T> = { status: 'absent' } | { status: 'invalid'; error: string } | { status: 'ok'; data: T };
/** Parse committed ledger text. Canonical form (schema key order, two-space indent,
 * final LF) is mandatory: it rejects duplicate keys, which JSON.parse would silently
 * resolve to the last value while a reviewer reads the first. */
export function parseLedger<T>(text: string | null, schema: z.ZodType<T>): LedgerParse<T> {
  if (text === null) return { status: 'absent' };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { status: 'invalid', error: 'invalid_json' }; }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { status: 'invalid', error: 'invalid_schema' };
  if (JSON.stringify(parsed.data, null, 2) + '\n' !== text) return { status: 'invalid', error: 'non_canonical_json' };
  return { status: 'ok', data: parsed.data };
}
export const canonicalLedger = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

export type DebtRecord = {
  slug: string; recordSha256: string; gitBlob: string; path: string; errors: readonly string[];
  coordinates?: { latitude: number; longitude: number } | null;
};
/** Facts the CLI reads from Git. All of them come from committed objects. */
export type GateContext = {
  mergeBase: string;
  /** Paths changed between merge-base and head (git diff --name-only). */
  changedPaths: readonly string[];
  /** Any commit reachable from the merge-base ever contained the debt ledger. */
  ledgerInBaseHistory: boolean;
  /** baselineCommit of the head ledger is an ancestor of the merge-base. */
  baselineCommitIsAncestor: boolean;
  /** Users named by the last matching CODEOWNERS rule at the merge-base. */
  debtOwners: readonly string[];
  territoryOwners: readonly string[];
};
export type GateInput = {
  baseDebt: string | null; headDebt: string | null;
  baseTerritory: string | null; headTerritory: string | null;
  baseRecords: readonly DebtRecord[]; headRecords: readonly DebtRecord[];
  now: Date; context: GateContext;
};
export type GateResult = { mode: 'steady' | 'bootstrap' | 'invalid'; errors: string[]; waived: string[]; reviewed: string[] };

const candidateKeys = (records: readonly DebtRecord[]) => new Map(records.flatMap(r =>
  r.errors.filter(x => (waivableRules as readonly string[]).includes(x)).map(ruleId => [key({ slug: r.slug, ruleId }), r.recordSha256] as const)));

export function validateGate(input: GateInput): GateResult {
  const errors: string[] = [], waived: string[] = [], reviewed: string[] = [];
  const done = (mode: GateResult['mode']): GateResult => ({ mode, errors: [...new Set(errors)].sort(), waived: waived.sort(), reviewed: reviewed.sort() });
  const at = input.now.getTime();
  if (!Number.isFinite(at)) { errors.push('invalid_clock'); return done('invalid'); }
  const { context: cx } = input;
  const base = parseLedger(input.baseDebt, debtBaselineSchema);
  const head = parseLedger(input.headDebt, debtBaselineSchema);
  if (base.status === 'invalid') errors.push('base_ledger:' + base.error);
  if (head.status === 'invalid') errors.push('head_ledger:' + head.error);
  if (head.status === 'absent') errors.push(base.status === 'absent' ? 'missing_baseline' : 'deleted_baseline');
  if (base.status === 'invalid' || head.status !== 'ok') return done('invalid');
  const h = head.data;
  const mode = base.status === 'absent' ? 'bootstrap' : 'steady';

  const oldRecords = new Map(input.baseRecords.map(r => [r.slug, r]));
  const records = new Map(input.headRecords.map(r => [r.slug, r]));
  if (oldRecords.size !== input.baseRecords.length || records.size !== input.headRecords.length) errors.push('duplicate_record');
  if (Date.parse(h.generatedAt) > at) errors.push('future_baseline');

  if (mode === 'bootstrap') {
    // One-time, mechanically checked inventory. Human acceptance is the CODEOWNERS review.
    if (cx.ledgerInBaseHistory) errors.push('bootstrap_already_used');
    for (const p of cx.changedPaths) if (p !== DEBT_LEDGER_PATH) errors.push('bootstrap_scope:' + p);
    if (h.baselineCommit !== cx.mergeBase) errors.push('bootstrap_baseline_commit');
    if (!cx.debtOwners.length) errors.push('bootstrap_requires_codeowners');
    const expected = candidateKeys(input.baseRecords);
    for (const e of h.entries) {
      const k = key(e);
      if (!expected.has(k)) errors.push('bootstrap_extra_entry:' + k);
      else if (expected.get(k) !== e.recordSha256) errors.push('bootstrap_hash:' + k);
      if (e.createdAt !== h.generatedAt) errors.push('bootstrap_created_at:' + k);
      if (cx.debtOwners.length && !cx.debtOwners.includes(e.owner)) errors.push('bootstrap_owner_not_codeowner:' + k);
    }
    const listed = new Set(h.entries.map(key));
    for (const k of expected.keys()) if (!listed.has(k)) errors.push('bootstrap_missing_entry:' + k);
  } else {
    const b = (base as { data: DebtBaseline }).data;
    if (b.baselineCommit !== h.baselineCommit || b.generatedAt !== h.generatedAt) errors.push('baseline_metadata_changed');
    if (!cx.baselineCommitIsAncestor) errors.push('baseline_commit_not_ancestor');
  }

  const prev = mode === 'steady' ? new Map((base as { data: DebtBaseline }).data.entries.map(e => [key(e), e])) : null;
  const permitted = new Set<string>();
  for (const e of h.entries) {
    const k = key(e), before = oldRecords.get(e.slug), after = records.get(e.slug);
    if (prev && (!prev.has(k) || !isDeepStrictEqual(e, prev.get(k)))) { errors.push('new_or_changed_debt:' + k); continue; }
    if (Date.parse(e.createdAt) > at || Date.parse(e.expiresAt) <= at) { errors.push('expired_or_future_debt:' + k); continue; }
    if (!before || !after || before.path !== after.path || before.gitBlob !== after.gitBlob ||
        before.recordSha256 !== e.recordSha256 || after.recordSha256 !== e.recordSha256) { errors.push('changed_or_missing_record:' + k); continue; }
    if (!before.errors.includes(e.ruleId) || !after.errors.includes(e.ruleId)) { errors.push('stale_or_unfounded_debt:' + k); continue; }
    permitted.add(k);
  }

  const territory = territoryReviews(input, records, errors);
  for (const r of input.headRecords) for (const ruleId of new Set(r.errors)) {
    const k = key({ slug: r.slug, ruleId });
    if (permitted.has(k)) waived.push(k);
    else if (ruleId === TERRITORY_RULE && territory.has(r.slug)) reviewed.push(k);
    else errors.push((ruleId === TERRITORY_RULE ? 'territory_unreviewed:' : 'unwaived:') + k);
  }
  return done(mode);
}

/** Valid reviews by slug. Changed entries must be signed by a CODEOWNER of the
 * territory ledger; stale entries (pin moved, record fixed or gone) fail. */
function territoryReviews(input: GateInput, records: Map<string, DebtRecord>, errors: string[]): Set<string> {
  const ok = new Set<string>();
  const head = parseLedger(input.headTerritory, territoryLedgerSchema);
  const base = parseLedger(input.baseTerritory, territoryLedgerSchema);
  if (head.status === 'invalid') { errors.push('territory_ledger:' + head.error); return ok; }
  if (head.status === 'absent') return ok;
  const before = new Map(base.status === 'ok' ? base.data.entries.map(e => [e.slug, e]) : []);
  const owners = input.context.territoryOwners;
  for (const e of head.data.entries) {
    const r = records.get(e.slug);
    if (Date.parse(e.reviewedAt) > input.now.getTime()) { errors.push('future_territory_review:' + e.slug); continue; }
    if (!isDeepStrictEqual(before.get(e.slug), e) && !owners.includes(e.owner)) { errors.push('territory_owner_not_codeowner:' + e.slug); continue; }
    if (!r || !r.errors.includes(TERRITORY_RULE) || !r.coordinates ||
        !Object.is(r.coordinates.latitude, e.latitude) || !Object.is(r.coordinates.longitude, e.longitude)) {
      errors.push('stale_territory_review:' + e.slug); continue;
    }
    ok.add(e.slug);
  }
  return ok;
}

/** Minimal CODEOWNERS reader: the LAST matching rule wins, as on GitHub. Supports
 * `*`, exact paths and directory prefixes (`/dir/`); other globs never match, so an
 * unsupported rule yields no owner (fail closed). Only user owners count; teams and
 * e-mails cannot be checked offline. */
export function codeownersFor(text: string | null, path: string): string[] {
  if (!text) return [];
  let owners: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const clean = line.replace(/(^|\s)#.*$/, '').trim();
    if (!clean) continue;
    const [pattern, ...rest] = clean.split(/\s+/);
    const p = pattern.replace(/^\//, '');
    const matches = pattern === '*' || p === path || (p.endsWith('/') && path.startsWith(p));
    if (matches) owners = rest.filter(o => /^@[A-Za-z0-9-]+$/.test(o)).map(o => o.slice(1));
  }
  return owners.filter(o => githubLogin.safeParse(o).success);
}
