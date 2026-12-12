import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseFrontmatter } from 'astro/markdown';
import { parseEvidence } from '../../src/lib/clinic-evidence.ts';
import { attachEditorEvidence, canWriteProposal, fieldsRequiringReview, proposalEvidence, toEvidenceV2 } from '../../src/lib/admin/clinic-proposal-evidence.ts';
import { markdownBody, proposalMarkdown } from '../../src/lib/admin/clinic-proposal-markdown.ts';

const now = '2026-12-11T18:00:00Z';
const slug = 'clinica-ejemplo';

test('administración conserva el legado sin sidecar y lee v1/v2 sin confirmar v1', () => {
  for (const path of ['evidence-v1-panel.json', 'evidence-v2-verified.json']) {
    const raw = JSON.parse(readFileSync(new URL(`../fixtures/clinics/${path}`, import.meta.url), 'utf8'));
    raw.slug = slug;
    assert.equal(parseEvidence(raw, slug).success, true);
    const adapted = proposalEvidence(raw, slug, now);
    assert.equal(adapted?.schemaVersion, 2);
    if (raw.schemaVersion === 1) assert.ok(adapted?.facts.every(({ status }) => status === 'under_review'));
  }
  assert.deepEqual(toEvidenceV2(null, slug, now).facts, []);
});

test('escribir solo teléfono conserva los demás campos y el cuerpo en todo el catálogo', () => {
  const directory = new URL('../../src/content/clinicas/', import.meta.url);
  const files = readdirSync(directory).filter((file) => file.endsWith('.md') && !file.startsWith('_'));
  assert.ok(files.length > 0);
  const compare = (fixture: string, label: string) => {
    const saved = proposalMarkdown(fixture, { telefono1: '2123-4567' }).content;
    assert.deepEqual(parseFrontmatter(saved).frontmatter, { ...parseFrontmatter(fixture).frontmatter, telefono1: '2123-4567' }, label);
    assert.equal(markdownBody(saved), markdownBody(fixture), label);
  };
  for (const file of files) compare(readFileSync(new URL(file, directory), 'utf8'), file);
  const legacy = readFileSync(new URL('agromedica-escazu.md', directory), 'utf8');
  for (const value of ['@cuenta', 'facebook.com/sede']) {
    compare(legacy.replace(/^facebook:.*$/m, `facebook: "${value}"`), value);
  }
});

test('un hecho exige respaldo vigente y del mismo valor y conserva alcance y decisión anterior', () => {
  const next = toEvidenceV2(null, slug, now);
  next.externalRefs = { emergencyAccess: `research/emergency-access-evidence.json#${slug}` };
  const value = 'https://www.facebook.com/sede/';
  next.sources.push({ id: 'original', kind: 'official_social', platform: 'facebook', url: value, method: 'navegador_dueno', reuse: 'public_fact', consultedAt: now, capturedBy: 'operator' });
  next.sources.push({ id: 'copia', kind: 'official_social', url: 'https://www.instagram.com/sede/', originId: 'original', reuse: 'link_only', consultedAt: now, capturedBy: 'operator' });
  next.facts.push({ field: 'facebook', value, status: 'confirmed', confidence: 'high', sources: ['copia'], observedAt: now, validFrom: now, validUntil: '2026-12-14T00:00:00Z', reviewBy: '2026-12-20', replaces: { decision: 'revision-anterior', reason: 'La sede cambió de perfil' } });
  assert.equal(parseEvidence(next, slug).success, true);
  assert.deepEqual(fieldsRequiringReview({ facebook: value }, next, new Date(now)), []);
  assert.deepEqual(fieldsRequiringReview({ facebook: `${value}otro` }, next, new Date(now)), ['facebook']);
  assert.deepEqual(fieldsRequiringReview({ facebook: value }, next, new Date('2026-12-15')), ['facebook']);
  assert.deepEqual(fieldsRequiringReview({ facebook: value, schedule_v1: {} }, toEvidenceV2(null, slug, now), new Date(now)), ['facebook', 'schedule_v1']);
});

test('las fuentes de editor declaran respaldo exacto y caducidad de 90, 180 y 365 días', () => {
  const common = { url: '', platform: '', method: '', reference: '' };
  const evidence = toEvidenceV2(null, slug, now);
  attachEditorEvidence(evidence, { ...common, kind: 'direct_confirmation', method: 'whatsapp', reference: 'ref-a', service: 'urgencias' },
    [{ field: 'telefono2', value: '2123-4567' }], now);
  attachEditorEvidence(evidence, { ...common, kind: 'official_site', url: 'https://example.test/horario' },
    [{ field: 'horarioTexto', value: 'L a V, 8 a 17' }], now);
  attachEditorEvidence(evidence, { ...common, kind: 'official_social', platform: 'facebook', url: 'https://www.facebook.com/sede/' },
    [{ field: 'telefono1', value: '2123-4567' }], now);
  assert.deepEqual(evidence.facts.map(fact => [fact.status, fact.scope?.service, fact.reviewBy]), [
    ['confirmed', 'urgencias', '2027-03-11'], ['confirmed', 'consulta', '2027-06-09'], ['confirmed', 'general', '2027-12-11'],
  ]);
  assert.ok(evidence.sources.every(source => source.reuse === 'public_fact'));
  assert.throws(() => attachEditorEvidence(evidence, { ...common, kind: 'official_social', url: 'https://www.facebook.com/sede/' }, [], now), /plataforma/);
  assert.throws(() => attachEditorEvidence(evidence, { ...common, kind: 'official_site' }, [], now), /requiere url/);
});

test('paquete publicable descarta identidad privada estructurada, correo y teléfono fuera de contacto comercial', () => {
  const evidence = toEvidenceV2(null, slug, now);
  assert.equal(canWriteProposal({ telefono1: '2123-4567' }, evidence), true);
  assert.equal(canWriteProposal({ reporterName: 'Identidad Sintética' }, evidence), false);
  assert.equal(canWriteProposal({}, evidence, 'Informante: Identidad Sintética'), false);
  assert.equal(canWriteProposal({}, evidence, 'Escribir a alguien@example.test'), false);
  assert.equal(canWriteProposal({}, evidence, 'Teléfono de prueba 8123-4567'), false);
});
