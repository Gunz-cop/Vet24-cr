import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { isCanonicalProvince, publishedProvinces } from '../../src/lib/provinces.ts';

// AUD-SITE-03: a non-canonical `provincia` drops a clinic out of provincial listings, Markdown and the API.
test('only exact published province names are canonical; nothing is guessed', () => {
  assert.equal(publishedProvinces.length, 7);
  for (const name of ['San José', 'Heredia', 'Alajuela', 'Cartago', 'Guanacaste', 'Puntarenas', 'Limón']) assert.equal(isCanonicalProvince(name), true, name);
  for (const bad of ['Heredia / Alajuela', 'Heredia/Alajuela', 'heredia', 'HEREDIA', 'San Jose', 'San José, Costa Rica', 'Provincia de Heredia', ' Heredia', 'Heredia ', 'Limon', '', null, undefined, 7])
    assert.equal(isCanonicalProvince(bad), false, String(bad));
});

// Synthetic ficha: a compound province is detected, and the same file with the exact name is not.
test('a synthetic ficha with a compound province is flagged', () => {
  const provincia = (text: string) => /^provincia:\s*"?(.*?)"?\s*$/m.exec(text)?.[1];
  assert.equal(isCanonicalProvince(provincia('provincia: "Heredia / Alajuela"\nzona: "X"')), false);
  assert.equal(isCanonicalProvince(provincia('provincia: "Heredia"\nzona: "X"')), true);
});

// Real catalogue: the single known exception is listed explicitly. A new non-canonical
// ficha fails this test; fixing the known one fails it too, as a reminder to delete the exception.
// Owner decision pending: docs/admin/auditorias/correcciones-prioritarias-runtime.md.
const KNOWN_EXCEPTIONS = ['pets-plus-san-antonio-belen'];
test('every ficha uses a canonical province, except the documented exception', () => {
  const dir = 'src/content/clinicas/';
  const offenders = readdirSync(dir).filter(f => f.endsWith('.md'))
    .filter(f => !isCanonicalProvince(/^provincia:\s*"?(.*?)"?\s*$/m.exec(readFileSync(dir + f, 'utf8'))?.[1]))
    .map(f => f.replace(/\.md$/, ''));
  assert.deepEqual(offenders, KNOWN_EXCEPTIONS);
});
