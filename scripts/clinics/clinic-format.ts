import { isDeepStrictEqual } from 'node:util';
import { parseFrontmatter } from '@astrojs/internal-helpers/frontmatter';
import { clinicSchema } from '../../src/lib/clinic-schema.ts';
import { inspectClinicDocument } from './clinic-frontmatter.ts';

export type FormatPlan =
  | { action: 'unchanged'; bytes: Uint8Array }
  | { action: 'blocked'; reason: string }
  | { action: 'normalize'; bytes: Uint8Array; fixes: ('bom' | 'compact_id')[] };

/** Restrict the change to a leading UTF-8 BOM and the known compact id fence.
 * Preserve every other byte, including trailing spaces, CRLF, comments and body.
 * The pinned Astro helper is intentionally a test oracle, not a runtime dependency. */
export function planClinicFormat(path: string, bytes: Uint8Array): FormatPlan {
  let original: string;
  try { original = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { return { action: 'blocked', reason: 'invalid_utf8' }; }
  const fixes: ('bom' | 'compact_id')[] = [];
  let candidate = original;
  if (candidate.startsWith('\uFEFF')) {
    candidate = candidate.slice(1);
    fixes.push('bom');
  }
  if (/^---id:[ \t]/.test(candidate)) {
    const newline = candidate.match(/\r\n|\n|\r/)?.[0];
    if (!newline) return { action: 'blocked', reason: 'missing_line_end' };
    candidate = '---' + newline + candidate.slice(3);
    fixes.push('compact_id');
  }
  if (!fixes.length) return { action: 'unchanged', bytes };
  if (!/^---[ \t]*(?:\r\n|\n|\r)/.test(candidate)) {
    return { action: 'blocked', reason: 'unsupported_opening' };
  }
  // The actual Markdown entry type calls safeParseFrontmatter (empty-with-spaces)
  // and trims its body. Compare both raw parsed maps and effective schema values.
  try {
    const before = parseFrontmatter(original, { frontmatter: 'empty-with-spaces' });
    const after = parseFrontmatter(candidate, { frontmatter: 'empty-with-spaces' });
    const a = clinicSchema.safeParse(before.frontmatter);
    const b = clinicSchema.safeParse(after.frontmatter);
    if (!a.success || !b.success ||
        !isDeepStrictEqual(before.frontmatter, after.frontmatter) ||
        !isDeepStrictEqual(a.data, b.data) ||
        before.content.trim() !== after.content.trim()) {
      return { action: 'blocked', reason: 'legacy_equivalence_failed' };
    }
    const encoded = new TextEncoder().encode(candidate);
    const strict = inspectClinicDocument(path, encoded);
    if (!strict.clinic || !isDeepStrictEqual(strict.clinic, b.data)) {
      return { action: 'blocked', reason: 'strict_equivalence_failed' };
    }
    if (strict.issues.some(i => ['invalid_slug', 'slug_filename_mismatch', 'invalid_id'].includes(i.code))) {
      return { action: 'blocked', reason: 'identity_review' };
    }
    return { action: 'normalize', bytes: encoded, fixes };
  } catch { return { action: 'blocked', reason: 'legacy_reader_failed' }; }
}
