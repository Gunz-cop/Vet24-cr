import { execFileSync } from 'node:child_process';
import {parseLinkzipCache} from '../../src/lib/linkzip-cache-contract.ts';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parseDocument, isMap, isScalar } from 'yaml';
import { readDebtCatalog, readCommittedText } from './debt-catalog.ts';
import { inspectClinicDocument } from './clinic-frontmatter.ts';
import { normalizeClinicLink, clinicPageHref as pageHref, clinicLinkLabel, type ClinicLinkField } from '../../src/lib/clinic-links.ts';

/* H-09 evaluation, read-only: can each waivable legacy URL be replaced by its
 * canonical form without changing anything a visitor sees? Never writes a file.
 * Normalization is syntax, not verification: a link can still be dead or wrong. */
const args = process.argv.slice(2);
const strategy = args.includes('--page-preserving') ? 'page-preserving' : 'canonical';
const excludeGocha=args.includes('--exclude-gocha');
const [ref = 'HEAD', ...extra] = args.filter(a => a !== '--page-preserving' && a !== '--exclude-gocha');
if (extra.length || ref.startsWith('-')) throw new Error('Uso: node scripts/clinics/plan-url-normalization.ts [ref] [--page-preserving]');
// canonical: normalizeClinicLink output (adds a trailing slash to bare hosts).
// page-preserving: the exact href the public page already builds, so href and
// shortener key stay identical; only the displayed text changes.
const { commit, records } = readDebtCatalog(ref);
// The plan reads the exact committed cache, not the working directory.
const cacheText=readCommittedText(commit,'src/linkzip-cache.json');
if(cacheText===null)throw Error('missing_committed_linkzip_cache');
const linkzip=parseLinkzipCache(cacheText);
if(!linkzip)throw Error('invalid_committed_linkzip_cache');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
type Change = { slug: string; field: ClinicLinkField; before: string; after: string; kind: string;
  pageHrefUnchanged: boolean; shortenedHrefUnchanged: boolean; displayTextUnchanged: boolean; linkzipHit: boolean };
const deferred:{slug:string;field:ClinicLinkField;reason:string}[]=[];
const changes: Change[] = [], blocked: { slug: string; reason: string }[] = [], plans: { slug: string; path:string; gitBlob:string; beforeSha256: string; afterSha256: string; fields:ClinicLinkField[] }[] = [];

for (const r of records) {
  const allFields = r.errors.filter(e => e.startsWith('legacy_url:')).map(e => e.slice('legacy_url:'.length) as ClinicLinkField);
  const fields=allFields.filter(field=>{
    if(excludeGocha&&r.slug==='veterinaria-gocha-santo-domingo'&&field==='web'){
      deferred.push({slug:r.slug,field,reason:'separate_editorial_proposal_61'});
      return false;
    }return true;
  });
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
    if(!hBefore||!hAfter){blocked.push({slug:r.slug,reason:'missing_href:'+field});continue;}
    local.push({ slug: r.slug, field, before, after, kind, pageHrefUnchanged: hBefore === hAfter,
      shortenedHrefUnchanged: (linkzip[hBefore] || hBefore) === (linkzip[hAfter] || hAfter), displayTextUnchanged: clinicLinkLabel(field,before)===clinicLinkLabel(field,after), linkzipHit: Object.hasOwn(linkzip,hBefore) });
    edits.push({ start: opening[0].length + node.range[0], end: opening[0].length + node.range[1], value: JSON.stringify(after) });
  }
  if (edits.length !== fields.length) continue;
  for (const e of edits.sort((a, b) => b.start - a.start)) text = text.slice(0, e.start) + e.value + text.slice(e.end);
  const out = Buffer.from(text, 'utf8');
  const a = inspectClinicDocument(r.path, bytes), b = inspectClinicDocument(r.path, out);
  const expect = { ...a.clinic } as Record<string, unknown>;
  for (const c of local) expect[c.field] = c.after;
  const remaining = b.issues.filter(i => i.severity === 'error' && !deferred.some(d=>d.slug===r.slug&&d.field===i.field&&i.code==='invalid_or_legacy_url'));
  if (!a.clinic || !b.clinic || !isDeepStrictEqual(expect, b.clinic) || a.body !== b.body || remaining.length) {
    blocked.push({ slug: r.slug, reason: 'equivalence_failed:' + remaining.map(i => i.code + ':' + i.field).join(',') }); continue;
  }
  changes.push(...local);
  plans.push({ slug: r.slug, path:r.path, gitBlob:r.gitBlob, beforeSha256: sha(bytes), afterSha256: sha(out),fields });
}
const byKind: Record<string, number> = {};
for (const c of changes) byKind[c.kind] = (byKind[c.kind] ?? 0) + 1;
console.log(JSON.stringify({
  scope: 'simulation-only-no-files-written', strategy, commit,
  affectedRecords: plans.length, normalizable: changes.length, blocked: blocked.length,
  pageHrefUnchanged: changes.filter(c => c.pageHrefUnchanged).length,
  shortenedHrefUnchanged: changes.filter(c => c.shortenedHrefUnchanged).length,
  linkzipHits: changes.filter(c => c.linkzipHit).length,
  displayTextChanged: changes.filter(c=>!c.displayTextUnchanged).length, byKind, blockedDetail: blocked, deferred,
  changes: changes.map(({ before, ...c }) => ({ ...c, beforeLength: before.length })), plans,
}, null, 2));
