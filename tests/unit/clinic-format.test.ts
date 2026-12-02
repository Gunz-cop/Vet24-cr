import test from 'node:test';
import assert from 'node:assert/strict';
import { planClinicFormat } from '../../scripts/clinics/clinic-format.ts';

const fixture = ['---', 'id: 1', 'nombre: Prueba', 'provincia: San José', 'zona: Centro',
  'direccion: Calle', 'horarioTexto: Por confirmar', 'categoriaHorario: Horario normal',
  'emergencias24h: false', 'atiendeExoticos: false', 'cirugiaEmergencia: false',
  'slug: sede', 'estado: pendiente', 'copyDiferenciador: Texto',
  'latitude: 9.93', 'longitude: -84.08', '# comentario', '---', '', 'Texto  ', '---', ''].join('\n');
const path = 'src/content/clinicas/sede.md';
const plan = (s: string) => planClinicFormat(path, Buffer.from(s));
for (const crlf of [false, true]) {
  for (const variant of ['bom', 'compact', 'both']) {
    test('normalización equivalente: ' + variant + ' / ' + (crlf ? 'CRLF' : 'LF'), () => {
      const expected = crlf ? fixture.replace(/\n/g, '\r\n') : fixture;
      let old = expected;
      if (variant !== 'bom') old = old.replace(/^---\r?\n/, '---');
      if (variant !== 'compact') old = '\uFEFF' + old;
      const r = plan(old);
      assert.equal(r.action, 'normalize');
      if (r.action !== 'normalize') return;
      assert.deepEqual(Buffer.from(r.bytes), Buffer.from(expected));
      assert.equal(planClinicFormat(path, r.bytes).action, 'unchanged');
    });
  }
}
test('no modifica ficha sana ni acepta UTF-8 inválido, identidad distinta o YAML ambiguo', () => {
  assert.equal(plan(fixture).action, 'unchanged');
  assert.equal(planClinicFormat(path, Uint8Array.of(255)).action, 'blocked');
  assert.equal(plan('\uFEFF' + fixture.replace('slug: sede', 'slug: otra')).action, 'blocked');
  assert.equal(plan('\uFEFF' + fixture.replace('id: 1', 'id: 1\nid: 2')).action, 'blocked');
  assert.equal(plan('\uFEFFtexto').action, 'blocked');
});
