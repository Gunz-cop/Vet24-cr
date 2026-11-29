import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parseDocument, isMap, isScalar } from 'yaml';
import { readDebtCatalog } from './debt-catalog.ts';
import { inspectClinicDocument } from './clinic-frontmatter.ts';
import { readFileSync } from 'node:fs';
import { normalizeClinicLink, type ClinicLinkField } from '../../src/lib/clinic-links.ts';

/* H-09 evaluation, read-only: can each waivable legacy URL be replaced by its
 * canonical form without changing anything a visitor sees? Never writes a file.
 * Normalization is syntax, not verification: a link can still be dead or wrong. */
const args = process.argv.slice(2);
const strategy = args.includes('--page-preserving') ? 'page-preserving' : 'canonical';
const [ref = 'HEAD', ...extra] = args.filter(a => a !== '--page-preserving');
if (extra.length || ref.startsWith('-')) throw new Error('Uso: node scripts/clinics/plan-url-normalization.ts [ref] [--page-preserving]');
// canonical: normalizeClinicLink output (adds a trailing slash to bare hosts).
// page-preserving: the exact href the public page already builds, so href and
// shortener key stay identical; only the displayed text changes.
const { commit, records } = readDebtCatalog(ref);
/** Mirror of src/pages/clinica/[slug].astro:116-123 at the audited commit. The public
 * page does NOT call normalizeClinicLink: it builds its own href, shortens it through
 * src/linkzip-cache.json keyed by that exact string, and prints the raw value. */
const pageHref = (field: ClinicLinkField, v: string) => v.startsWith('http') ? v
  : field === 'instagram' ? `https://instagram.com/${v.replace('@', '')}` : `https://${v}`;
const linkzip = JSON.parse(readFileSync(new URL('../../src/linkzip-cache.json', import.meta.url), 'utf8')) as Record<string, string>;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
type Change = { slug: string; field: ClinicLinkField; before: string; after: string; kind: string;
  pageHrefUnchanged: boolean; shortenedHrefUnchanged: boolean; displayTextUnchanged: false; linkzipHit: boolean };
const changes: Change[] = [], blocked: { slug: string; reason: string }[] = [], plans: { slug: string; beforeSha256: string; afterSha256: string }[] = [];

for (const r of records) {
  const fields = r.errors.filter(e => e.startsWith('legacy_url:')).map(e => e.slice('legacy_url:'.length) as ClinicLinkField);
  if (!fields.length) continue;
  const bytes = execFileSync('git', ['cat-file', 'blob', r.gitBlob], { maxBuffer: 16 * 1024 * 1024 });
  let text = bytes.toString('utf8');
  const opening = /^---[ \t]*(?:\r\n|\n)/.exec(text);
  if (!opening) { blocked.push({ slug: r.slug, reason: 'no_frontmatter' }); continue; }
  const doc = parseDocument(text.slice(opening[0].length), { version: '1.2', schema: 'core', strict: true, uniqueKeys: true });
  if (!isMap(doc.contents)) { blocked.push({ slug: r.slug, reason: 'not_map' }); continue; }
  const edits: { start: number; end: number; value: string }[] = [];
  const local: Change[] = [];
  for (const field of fields) {
    const node = doc.contents.get(field, true);
    const before = isScalar(node) ? node.value : undefined;
    const canonical = normalizeClinicLink(field, before);
    const after = typeof before === 'string' && canonical ? (strategy === 'canonical' ? canonical : pageHref(field, before)) : null;
    if (!isScalar(node) || typeof before !== 'string' || !after || !node.range) { blocked.push({ slug: r.slug, reason: 'unexpected_node:' + field }); continue; }
    const kind = /^@/.test(before) ? 'instagram_handle' : /^http:\/\//i.test(before) ? 'http_to_https' : !/^[a-z][a-z\d+.-]*:/i.test(before) ? 'missing_scheme' : 'other';
    const hBefore = pageHref(field, before), hAfter = pageHref(field, after);
    local.push({ slug: r.slug, field, before, after, kind, pageHrefUnchanged: hBefore === hAfter,
      shortenedHrefUnchanged: (linkzip[hBefore] ?? hBefore) === (linkzip[hAfter] ?? hAfter), displayTextUnchanged: false, linkzipHit: hBefore in linkzip });
    edits.push({ start: opening[0].length + node.range[0], end: opening[0].length + node.range[1], value: JSON.stringify(after) });
  }
  if (edits.length !== fields.length) continue;
  for (const e of edits.sort((a, b) => b.start - a.start)) text = text.slice(0, e.start) + e.value + text.slice(e.end);
  const out = Buffer.from(text, 'utf8');
  const a = inspectClinicDocument(r.path, bytes), b = inspectClinicDocument(r.path, out);
  const expect = { ...a.clinic } as Record<string, unknown>;
  for (const c of local) expect[c.field] = c.after;
  const remaining = b.issues.filter(i => i.severity === 'error');
  if (!a.clinic || !b.clinic || !isDeepStrictEqual(expect, b.clinic) || a.body !== b.body || remaining.length) {
    blocked.push({ slug: r.slug, reason: 'equivalence_failed:' + remaining.map(i => i.code + ':' + i.field).join(',') }); continue;
  }
  changes.push(...local);
  plans.push({ slug: r.slug, beforeSha256: sha(bytes), afterSha256: sha(out) });
}
const byKind: Record<string, number> = {};
for (const c of changes) byKind[c.kind] = (byKind[c.kind] ?? 0) + 1;
console.log(JSON.stringify({
  scope: 'simulation-only-no-files-written', strategy, commit,
  affectedRecords: plans.length, normalizable: changes.length, blocked: blocked.length,
  pageHrefUnchanged: changes.filter(c => c.pageHrefUnchanged).length,
  shortenedHrefUnchanged: changes.filter(c => c.shortenedHrefUnchanged).length,
  linkzipHits: changes.filter(c => c.linkzipHit).length,
  displayTextChanged: changes.length, byKind, blockedDetail: blocked,
  changes: changes.map(({ before, ...c }) => ({ ...c, beforeLength: before.length })), plans,
}, null, 2));
