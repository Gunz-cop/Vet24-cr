import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../scripts/clinics/inventory-tree.mjs', import.meta.url));
const digest = (text: string | Uint8Array) => createHash('sha256').update(text).digest('hex');

test('inventario de Git: hashes exactos, LF sin perder BOM, salida estable y compatibilidad v1', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'vet24-inventory-'));
  try {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' });
    git('init', '-q');
    mkdirSync(join(cwd, 'src/content/clinicas/nested'), { recursive: true });
    mkdirSync(join(cwd, 'research/clinics'), { recursive: true });
    const path = join(cwd, 'src/content/clinicas/nested/sede.md');
    const original = '\uFEFF---\r\nslug: sede\r\n---\r\ntexto\r\n';
    writeFileSync(path, original);
    writeFileSync(join(cwd, 'src/content/clinicas/_borrador.md'), 'ignorar');
    writeFileSync(join(cwd, 'research/clinics/sede.json'), '{}\n');
    const invalid = Buffer.from([0xff, 0x0d, 0x0a, 0x00]);
    writeFileSync(join(cwd, 'src/content/clinicas/z-invalida.md'), invalid);
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture');
    const run = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' }));
    const plain = run();
    const hashed = run('--sha256');
    assert.equal(plain.schemaVersion, 1);
    assert.equal(plain.clinicCount, 2);
    assert.equal(plain.evidenceCount, 1);
    assert.equal(plain.records[0].recordSha256, undefined);
    assert.equal(hashed.schemaVersion, 2);
    assert.equal(hashed.records[0].rawSha256, digest(original));
    assert.equal(hashed.records[0].recordSha256, digest(original.replace(/\r\n/g, '\n')));
    assert.equal(hashed.records[1].rawSha256, digest(invalid));
    assert.equal(hashed.records[1].recordSha256, digest(Buffer.from([0xff, 0x0a, 0x00])));
    assert.equal(hashed.evidence[0].rawSha256, digest('{}\n'));
    writeFileSync(path, 'cambio local no comprometido');
    assert.deepEqual(run('--sha256'), hashed);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
