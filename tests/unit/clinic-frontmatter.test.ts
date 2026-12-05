import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectClinicDocument, catalogIdentityIssues } from '../../scripts/clinics/clinic-frontmatter.ts';

const fixture = (slug = 'sede', id = '1') => [
  '---', 'id: ' + id, 'nombre: Clínica de prueba', 'provincia: San José', 'zona: Centro',
  'direccion: Calle de prueba', 'horarioTexto: Por confirmar', 'categoriaHorario: Horario normal',
  'emergencias24h: false', 'atiendeExoticos: false', 'cirugiaEmergencia: false',
  'slug: ' + slug, 'estado: pendiente', 'copyDiferenciador: Texto de prueba',
  'latitude: 9.93', 'longitude: -84.08', '---', '', 'Texto editorial', '---', '',
].join('\n');
const inspect = (text: string, path = 'src/content/clinicas/sede.md') =>
  inspectClinicDocument(path, new TextEncoder().encode(text));
const has = (text: string, code: string) => assert.ok(inspect(text).issues.some(i => i.code === code), code);
const add = (text: string, field: string) => text.replace('\n---\n\n', '\n' + field + '\n---\n\n');

test('lectura real YAML, cuerpo intacto, CRLF, tipos y ausencia de cambios', () => {
  const raw = fixture().replace(/\n/g, '\r\n');
  const result = inspect(raw);
  assert.deepEqual(result.issues, []);
  assert.equal(result.clinic?.id, 1);
  assert.equal(result.clinic?.emergencias24h, false);
  assert.equal(result.body, '\r\nTexto editorial\r\n---\r\n');
});

test('rechaza BOM, delimitador heredado compacto, ausencia de cierre y UTF-8 inválido', () => {
  has('\uFEFF' + fixture(), 'bom');
  has(fixture().replace('---\nid:', '---id:'), 'invalid_opening_delimiter');
  has('---\nid: 1\n', 'missing_closing_delimiter');
  assert.equal(inspectClinicDocument('sede.md', Uint8Array.of(0xff)).issues[0].code, 'invalid_utf8');
});

test('rechaza YAML duplicado (incluso anidado), claves no string, aliases y merge', () => {
  has(add(fixture(), 'id: 2'), 'duplicate_yaml_key');
  has(add(fixture(), 'schedule_v1:\n  version: 1\n  version: 2'), 'duplicate_yaml_key');
  has(add(fixture(), '12: otro'), 'yaml_nonstring_key');
  has(add(fixture(), 'extra: &anchor prueba\nweb: *anchor'), 'yaml_alias');
  has(add(fixture(), '<<: {web: ejemplo}'), 'yaml_reserved_key');
});

test('rechaza campos desconocidos y tipos incorrectos sin coerción', () => {
  has(add(fixture(), 'extra: valor'), 'unknown_field');
  has(fixture().replace('emergencias24h: false', 'emergencias24h: "false"'), 'invalid_field');
  has(fixture().replace('latitude: 9.93', 'latitude: .inf'), 'invalid_field');
});

test('validación semántica: slug, coordenadas, fecha y URL insegura', () => {
  has(fixture('otra'), 'slug_filename_mismatch');
  has(fixture().replace('latitude: 9.93', 'latitude: 0').replace('longitude: -84.08', 'longitude: 0'), 'invalid_coordinates');
  has(fixture().replace('latitude: 9.93', 'latitude: 95'), 'invalid_coordinates');
  has(fixture().replace('latitude: 9.93', 'latitude: 5.52'), 'territory_review');
  has(add(fixture(), 'last_verified: 2026-02-30'), 'invalid_date');
  has(add(fixture(), 'web: javascript:alert(1)'), 'invalid_or_legacy_url');
  has(add(fixture(), 'facebook: https://facebook.com.ejemplo.invalid/sede'), 'invalid_or_legacy_url');
});

test('id histórico numérico y string equivalente se detectan, slug duplicado también', () => {
  const a = inspect(fixture());
  const b = inspect(fixture('otra', '"1"'), 'src/content/clinicas/otra.md');
  const c = inspect(fixture('sede', '3'), 'src/content/clinicas/otra.md');
  assert.equal(catalogIdentityIssues([a, b]).filter(i => i.code === 'duplicate_id').length, 2);
  assert.equal(catalogIdentityIssues([a, c]).filter(i => i.code === 'duplicate_slug').length, 2);
});
