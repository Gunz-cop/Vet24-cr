import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, linkSync, symlinkSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertClean, buildEnv, checkServerEnv } from "../../../scripts/laboratorio/artifact.mjs";
import { buildManifest, assertSafeRelative } from "../../../scripts/laboratorio/manifest.mjs";

const temp = mkdtempSync(join(tmpdir(), "vet24-lab46-"));
try {
  const marker = "LAB46_VALOR_SINTETICO";
  const server = join(temp, "server");
  mkdirSync(server);
  const canonical = 'Object.assign({"ASSETS_PREFIX":"","SSR":true}, {})';
  const fixtures = [
    ["canónico limpio", canonical, 1, 0, false],
    ["canónico con valor sintético", canonical.replace("{}", JSON.stringify({ LAB46_FIXTURE: marker })), 1, 1, true],
    ["formato alternativo junto a un bloque válido", canonical + "; Object.assign( { ASSETS_PREFIX: '' }, { LAB46_FIXTURE: '" + marker + "' });", 1, 0, false],
    ["objeto directo junto a un bloque válido", canonical + "; const env = { ASSETS_PREFIX: '', LAB46_FIXTURE: '" + marker + "' };", 1, 0, false],
  ];
  for (const [name, body, blocks, problems, markerReported] of fixtures) {
    writeFileSync(join(server, "fixture.mjs"), body);
    const result = checkServerEnv(server);
    assert.equal(result.blocks, blocks, name);
    assert.equal(result.problems.length, problems, name);
    assert.equal(result.problems.some((problem) => problem.includes(marker)), markerReported, name);
    if (markerReported) assert.throws(() => assertClean(result.problems, "Entorno de build"), (error) => error.message.includes(marker));
    console.log(JSON.stringify({ name, blocks, problems, markerReported }));
  }
  const childEnv = buildEnv({ CI: "true", LAB46_FIXTURE: marker, PATH: "fixture-path", HTTPS_PROXY: "fixture-proxy" });
  assert.deepEqual(Object.keys(childEnv).sort(), ["HTTPS_PROXY", "PATH"]);
  console.log("buildEnv: descartó CI y LAB46_FIXTURE, conservó PATH y HTTPS_PROXY.");

  const client = join(temp, "dist-laboratorio");
  mkdirSync(client);
  writeFileSync(join(temp, "wrangler.laboratorio.remoto.json"), "{}");
  const artifact = join(client, "asset.txt");
  writeFileSync(artifact, "revisado");
  const reviewed = buildManifest(temp);
  assert.equal(buildManifest(temp), reviewed);
  writeFileSync(artifact, "cambio sintético");
  assert.notEqual(buildManifest(temp), reviewed);
  assert.equal(readFileSync(artifact, "utf8"), "cambio sintético");
  const replacement = join(temp, "replacement.txt");
  writeFileSync(replacement, "reemplazo sintético");
  renameSync(replacement, artifact);
  assert.equal(readFileSync(artifact, "utf8"), "reemplazo sintético");
  assert.notEqual(buildManifest(temp), reviewed);
  console.log("Manifiesto: el consumidor ve la edición y la sustitución posteriores; una nueva verificación las detecta.");

  const shared = join(client, "linked.txt");
  linkSync(artifact, shared);
  assert.throws(() => buildManifest(temp), { name: "UnsafeArtifactError" });
  rmSync(shared);
  const other = join(temp, "outside");
  mkdirSync(other);
  const alias = join(client, "dir-alias");
  symlinkSync(other, alias, process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => buildManifest(temp), { name: "UnsafeArtifactError" });
  console.log("Manifiesto: enlace duro y alias de directorio rechazados.");

  for (const name of ["../fixture", "/fixture", "C:/fixture", "a//b", "a\\b", "a\nb"]) {
    assert.throws(() => assertSafeRelative(name), { name: "UnsafeArtifactError" });
  }
  console.log("Manifiesto: 6 rutas inseguras rechazadas.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
