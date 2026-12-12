import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  baselineGrowth,
  classifySource,
  compareWithBaseline,
  normalizeDistPath,
  scanDistText,
  scanSourceText,
  termsIn,
  validateBaseline,
} from '../../scripts/verification/tier-freeze.mjs';

const ids = (text: string) => termsIn(text).map((t: { id: string }) => t.id);

test('detecta cada término prohibido, también en identificadores y sin la palabra en el texto visible', () => {
  assert.deepEqual(ids('const x = clinic.data.emergency_tier;'), ['emergency_tier']);
  assert.ok(ids("card.getAttribute('data-tier')").includes('data-tier'));
  assert.ok(ids('el.dataset.tier').includes('data-tier'));
  assert.ok(ids('<b>Tier B</b>').includes('tier-label'));
  assert.ok(ids('let closestTierAB = null;').includes('tier-identifier'));
  assert.ok(ids('Emergencia  Parcial').includes('emergencia-parcial'));
  assert.ok(ids('Clasificación Operativa').includes('clasificacion-operativa'));
  assert.ok(ids('Nivel de emergencia registrado').includes('nivel-de-emergencia'));
  assert.ok(ids('Lista de las mejores clínicas veterinarias').includes('ranking'));
  assert.ok(ids('Top 10 veterinarias de San José').includes('ranking'));
});

test('no confunde palabras comunes que contienen «tier»', () => {
  assert.deepEqual(ids('Dra. Gutierrez'), []);
  assert.deepEqual(ids('si existieran'), []);
  assert.deepEqual(ids('Tierra Blanca, tierra fértil'), []);
  assert.deepEqual(ids('top-0 left-4'), []);
});

test('los pares de clasificación y transición son cerrados', () => {
  const entry = { path: 'src/a.astro', locator: 'emergency_tier@L1', consumerKind: 'page', classification: 'public_runtime', sha256: 'x', sourceCommit: 'abc', ownerIssue: '#40', transitionPolicy: 'replace_with_emergency_access' };
  assert.deepEqual(validateBaseline({ schemaVersion: 1, entries: [entry] }), []);
  assert.equal(validateBaseline({ schemaVersion: 1, entries: [{ ...entry, transitionPolicy: 'retain_admin_only' }] }).length, 1);
  assert.equal(validateBaseline({ schemaVersion: 1, entries: [{ ...entry, classification: 'admin_legacy' }] }).length, 1);
  assert.equal(validateBaseline({ schemaVersion: 1, entries: [{ ...entry, classification: 'generated_artifact_to_scan' }] }).length, 1);
  assert.equal(validateBaseline({ schemaVersion: 1, entries: [{ ...entry, ownerIssue: '' }] }).length, 2);
  const adminInDist = { ...entry, path: 'dist/client/index.html', classification: 'admin_legacy', transitionPolicy: 'retain_admin_only' };
  assert.equal(validateBaseline({ schemaVersion: 1, entries: [adminInDist] }).length, 1);
});

test('el panel administrativo queda como deuda solo administrativa', () => {
  assert.equal(classifySource('src/lib/admin/x.ts', ['emergency_tier']).classification, 'admin_legacy');
  assert.equal(classifySource('src/pages/admin/nueva.astro', ['emergency_tier']).transitionPolicy, 'retain_admin_only');
  assert.equal(classifySource('src/lib/agent-content.ts', ['emergency_tier']).ownerIssue, '#42');
  assert.equal(classifySource('src/pages/index.astro', ['ranking']).classification, 'public_copy');
  assert.equal(classifySource('src/pages/index.astro', ['emergency_tier', 'emergencia-parcial']).classification, 'public_runtime');
});

const page = [
  '---',
  'const { emergency_tier = "Tier C" } = clinic.data;',
  '---',
  '<span>{emergency_tier}</span>',
].join('\n');

test('la deuda heredada exacta pasa aunque se muevan las líneas', () => {
  const baseline = scanSourceText('src/pages/x.astro', page, 'base');
  const moved = scanSourceText('src/pages/x.astro', `<!-- cabecera nueva -->\n\n${page}`, 'head');
  assert.deepEqual(compareWithBaseline(baseline, moved), { added: [], removed: [] });
});

test('falla ante un uso nuevo, un uso repetido o una línea heredada que cambia', () => {
  const baseline = scanSourceText('src/pages/x.astro', page, 'base');

  const newUse = scanSourceText('src/pages/x.astro', `${page}\n<div data-tier={clinic.data.emergency_tier}></div>`, 'head');
  assert.equal(compareWithBaseline(baseline, newUse).added.length, 1);

  const repeated = scanSourceText('src/pages/x.astro', `${page}\n<span>{emergency_tier}</span>`, 'head');
  assert.equal(compareWithBaseline(baseline, repeated).added.length, 1);

  const changed = scanSourceText('src/pages/x.astro', page.replace('"Tier C"', '"Tier A"'), 'head');
  const result = compareWithBaseline(baseline, changed);
  assert.equal(result.added.length, 1);
  assert.equal(result.removed.length, 1);

  const elsewhere = scanSourceText('src/pages/y.astro', page, 'head');
  assert.equal(compareWithBaseline(baseline, elsewhere).added.length, 2);
});

test('quitar usos heredados está permitido', () => {
  const baseline = scanSourceText('src/pages/x.astro', page, 'base');
  const cleaned = scanSourceText('src/pages/x.astro', '<span>{access.label}</span>', 'head');
  const result = compareWithBaseline(baseline, cleaned);
  assert.equal(result.added.length, 0);
  assert.equal(result.removed.length, 2);
});

test('la salida generada se compara por cantidad de usos por archivo, sin el hash del bundle', () => {
  assert.equal(normalizeDistPath('dist/client/_astro/FiltrosDashboard.astro_astro_type_script_index_0_lang.DkF3x9aB.js'), 'dist/client/_astro/FiltrosDashboard.astro_astro_type_script_index_0_lang.[hash].js');
  const before = scanDistText('dist/client/a.html', '<b>Tier A</b>', 'base');
  const same = scanDistText('dist/client/a.html', '<i>Tier A</i> y otro texto', 'head');
  const more = scanDistText('dist/client/a.html', '<b>Tier A</b> <b>Tier B</b>', 'head');
  assert.equal(compareWithBaseline(before, same).added.length, 0);
  assert.ok(compareWithBaseline(before, more).added.length > 0);
});

test('el baseline no puede crecer frente a la rama base', () => {
  const base = scanSourceText('src/pages/x.astro', page, 'base');
  const grown = [...base, ...scanSourceText('src/pages/y.astro', '<b>Tier A</b>', 'head')];
  assert.equal(baselineGrowth(base, base).length, 0);
  assert.equal(baselineGrowth(base, base.slice(1)).length, 0);
  assert.equal(baselineGrowth(base, grown).length, 1);
});
