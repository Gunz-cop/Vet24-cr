import { parseDocument, isMap, isScalar, visit } from 'yaml';
import { z } from 'zod';
import { clinicSchema } from '../../src/lib/clinic-schema.ts';
import { normalizeClinicLink } from '../../src/lib/clinic-links.ts';
import { insideCostaRicaReviewBox } from './field-values.ts';

const strictClinicSchema = clinicSchema.strict();
export type ClinicRecord = z.output<typeof clinicSchema>;
export type ClinicIssue = { path: string; code: string; field: string; severity: 'error' | 'warning' };
export type Inspection = { path: string; clinic: ClinicRecord | null; body: string | null; issues: ClinicIssue[] };

const MAX_BYTES = 256 * 1024;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const safeUrl = (value: string) => {
  if (!/^https:\/\//i.test(value) || value.length > 2048 || /[\s\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && url.hostname.includes('.');
  } catch { return false; }
};

/** Strict reader for research and proposed edits, not the public Astro loader.
 * Never writes a file, coerces legacy values or derives verification from flags. */
export function inspectClinicDocument(path: string, bytes: Uint8Array): Inspection {
  const result: Inspection = { path, clinic: null, body: null, issues: [] };
  const add = (code: string, field: string, severity: ClinicIssue['severity'] = 'error') =>
    result.issues.push({ path, code, field, severity });
  if (bytes.byteLength > MAX_BYTES) { add('file_too_large', 'frontmatter'); return result; }
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { add('invalid_utf8', 'frontmatter'); return result; }
  if (text.startsWith('\uFEFF')) { add('bom', 'frontmatter'); return result; }
  const opening = /^---[ \t]*(?:\r\n|\n|\r)/.exec(text);
  if (!opening) { add(text.startsWith('---') ? 'invalid_opening_delimiter' : 'missing_frontmatter', 'frontmatter'); return result; }
  const remainder = text.slice(opening[0].length);
  const closing = /^---[ \t]*(?:\r\n|\n|\r|$)/m.exec(remainder);
  if (!closing) { add('missing_closing_delimiter', 'frontmatter'); return result; }
  result.body = remainder.slice(closing.index + closing[0].length);

  let raw: unknown;
  try {
    const document = parseDocument(remainder.slice(0, closing.index), {
      version: '1.2', schema: 'core', strict: true, uniqueKeys: true, merge: false,
    });
    for (const error of document.errors) add(error.code === 'DUPLICATE_KEY' ? 'duplicate_yaml_key' : 'invalid_yaml', 'frontmatter');
    if (document.warnings.length) add('yaml_warning', 'frontmatter');
    if (result.issues.length) return result;
    if (!isMap(document.contents)) { add('yaml_not_mapping', 'frontmatter'); return result; }
    visit(document, {
      Alias() { add('yaml_alias', 'frontmatter'); },
      Pair(_key, pair) {
        if (!isScalar(pair.key) || typeof pair.key.value !== 'string') add('yaml_nonstring_key', 'frontmatter');
        else if (['<<', '__proto__', 'constructor', 'prototype'].includes(pair.key.value)) add('yaml_reserved_key', 'frontmatter');
      },
    });
    if (result.issues.length) return result;
    raw = document.toJS({ maxAliasCount: 0 });
  } catch { add('invalid_yaml', 'frontmatter'); return result; }

  const parsed = strictClinicSchema.safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      if (issue.code === 'unrecognized_keys') for (const key of issue.keys) add('unknown_field', [...issue.path, key].join('.'));
      else add('invalid_field', issue.path.join('.') || 'frontmatter');
    }
    return result;
  }
  const c = result.clinic = parsed.data;
  const fileSlug = path.split('/').at(-1)?.replace(/\.mdx?$/, '');
  if (!slugPattern.test(c.slug)) add('invalid_slug', 'slug');
  if (c.slug !== fileSlug) add('slug_filename_mismatch', 'slug');
  if (!String(c.id).trim() || (typeof c.id === 'number' && !Number.isSafeInteger(c.id))) add('invalid_id', 'id');
  for (const field of ['nombre', 'provincia', 'zona', 'direccion'] as const) if (!c[field].trim()) add('empty_required_field', field);
  const { latitude: lat, longitude: lng } = c;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) {
    add('invalid_coordinates', 'coordinates');
  } else if (!insideCostaRicaReviewBox(lat, lng)) {
    // Territorial review, never a proof of absence or presence.
    add('territory_review', 'coordinates');
  }
  if (c.last_verified && !z.iso.date().safeParse(c.last_verified).success) add('invalid_date', 'last_verified');
  for (const field of ['web', 'facebook', 'instagram'] as const) {
    const value = c[field];
    if (!value) continue;
    const normalized = normalizeClinicLink(field, value);
    if (!normalized || !safeUrl(value)) add('invalid_or_legacy_url', field);
  }
  for (const field of ['maps_url', 'waze_url'] as const) {
    if (c[field] && !safeUrl(c[field])) add('invalid_url', field);
  }
  for (const field of ['telefono1', 'telefono2', 'whatsapp'] as const) {
    if (c[field] && !/^(?:[245678]\d{3}-\d{4}|800-\d{3}-\d{4})$/.test(c[field])) add('phone_format', field, 'warning');
  }
  return result;
}

/** Check all parseable records, including those with semantic defects. Never deduplicate by phone alone. */
export function catalogIdentityIssues(records: readonly Inspection[]): ClinicIssue[] {
  const issues: ClinicIssue[] = [];
  for (const field of ['id', 'slug'] as const) {
    const groups = new Map<string, string[]>();
    for (const r of records) {
      if (!r.clinic) continue;
      const key = String(r.clinic[field]).trim();
      if (!key) continue;
      groups.set(key, [...(groups.get(key) ?? []), r.path]);
    }
    for (const group of groups.values()) if (group.length > 1) {
      for (const path of group) issues.push({ path, field, code: field === 'id' ? 'duplicate_id' : 'duplicate_slug', severity: 'error' });
    }
  }
  return issues;
}
