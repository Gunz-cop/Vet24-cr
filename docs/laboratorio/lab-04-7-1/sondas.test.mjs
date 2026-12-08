import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { assertClean, buildEnv, checkServerEnv } from "../../../scripts/laboratorio/artifact.mjs";
import { consumePackage } from "../../../scripts/laboratorio/package.mjs";

const marker = "LAB471_SYNTHETIC_DIAGNOSTIC";
const fragment = "const arbitraryFixtureCode";
const sha = "a".repeat(40);
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const script = (name) => fileURLToPath(new URL("../../../scripts/laboratorio/" + name, import.meta.url));

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), "vet24-audit-fixture-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function run(dir, args, stderr, status = 1) {
  const result = spawnSync(process.execPath, args, {
    cwd: dir, env: buildEnv(process.env), encoding: "utf8",
  });
  assert.ifError(result.error);
  assert.equal(result.status, status);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr.trim(), stderr);
  for (const text of [result.stdout, result.stderr]) {
    assert.equal(text.includes(marker), false);
    assert.equal(text.includes(fragment), false);
  }
}

test("los CLI redactan errores de parsing y de configuración", (t) => {
  const dir = temporary(t);
  const config = join(dir, "wrangler.laboratorio.toml");
  writeFileSync(config, "[broken " + marker);
  run(dir, [script("build.mjs")], "LAB_OPERATION_FAILED");
  writeFileSync(config, 'name = "' + marker + '"');
  mkdirSync(join(dir, "docs", "laboratorio"), { recursive: true });
  writeFileSync(join(dir, "docs", "laboratorio", "inventario.json"), "{}");
  writeFileSync(join(dir, "wrangler.toml"), "");
  run(dir, [script("build.mjs")], "LAB_OPERATION_FAILED");
  const invalid = Buffer.from('{"' + marker);
  writeFileSync(join(dir, "fixture.json"), invalid);
  run(dir, [script("package.mjs"), "consume", "fixture.json", sha, digest(invalid)], "LAB_OPERATION_FAILED");
  run(dir, [script("package.mjs"), "consume", "fixture.json", sha, "0".repeat(64)], "LAB_PACKAGE_DIGEST");
});

test("un fallo del compilador conserva solo el código del wrapper", (t) => {
  const dir = temporary(t);
  const config = "wrangler.laboratorio.toml";
  const inventory = "docs/laboratorio/inventario.json";
  for (const file of [config, inventory, "wrangler.toml"]) {
    const target = join(dir, file);
    mkdirSync(join(target, ".."), { recursive: true });
    copyFileSync(new URL("../../../" + file, import.meta.url), target);
  }
  const compiler = join(dir, "node_modules", "astro", "bin");
  mkdirSync(compiler, { recursive: true });
  writeFileSync(join(compiler, "astro.mjs"), [
    "console.log(" + JSON.stringify(marker) + ");",
    "console.error(" + JSON.stringify(fragment) + ");",
    "process.exitCode = 1;",
  ].join("\n"));
  run(dir, [script("build.mjs")], "LAB_ASTRO_BUILD");
});

test("AST y diagnóstico acotado para fixtures de JavaScript", (t) => {
  const dir = temporary(t);
  const file = join(dir, "bundle.mjs");
  const block = 'Object["assign"](({["ASSETS_PREFIX"]:void (0), BASE_URL:"/", DEV:false, MODE:"production", '
    + 'PROD:true, SITE:"https://laboratorio.vet24cr.com", SSR:true, PUBLIC_VET24_LAB:true, '
    + 'PUBLIC_VET24_LAB_SHA:"' + sha + '", PUBLIC_VET24_LAB_DIRTY:false}), ({}));';
  writeFileSync(file, block + "\n" + block);
  assert.deepEqual(checkServerEnv(dir, sha), { blocks: 2, problems: [] });
  for (const [source, code] of [
    [block.replace("SSR:true", "SSR:true, SSR:true"), "LAB_ENV_PROPERTY"],
    [block.replace("SSR:true", 'SSR:"' + marker + '"'), "LAB_ENV_PROPERTY"],
    [block.replace("SSR:true, ", ""), "LAB_ENV_INCOMPLETE"],
    [block + "\n" + fragment + " = ;", "LAB_ENV_PARSE"],
  ]) {
    writeFileSync(file, source);
    const { problems } = checkServerEnv(dir, sha);
    assert(problems.some((problem) => problem.startsWith(code)));
    assert(problems.every((problem) => /^LAB_ENV_[A-Z_]+ bundle\.mjs:\d+:\d+$/.test(problem)));
    assert.throws(() => assertClean(problems, "LAB_SERVER_ENV"), { message: "LAB_SERVER_ENV (" + problems.length + ")" });
  }
});

test("el canario sintético y las opciones del entorno quedan fuera del compilador", () => {
  const environment = buildEnv({
    PATH: "system-path", VET24_LAB_CANARY: marker, NODE_OPTIONS: marker,
    HTTPS_PROXY: marker, PUBLIC_AUDIT_FIXTURE: marker, CI: marker,
  });
  assert.deepEqual(environment, { PATH: "system-path", CLOUDFLARE_CF_FETCH_ENABLED: "false" });
});

test("el paquete rechaza colisiones de nombres antes de materializar", () => {
  for (const [first, second] of [
    ["dist-laboratorio/client/A.txt", "dist-laboratorio/client/a.txt"],
    ["dist-laboratorio/client/a", "dist-laboratorio/client/a/b"],
    ["dist-laboratorio/client/e\u0301.txt", "dist-laboratorio/client/\u00e9.txt"],
  ]) {
    const files = [[first, ""], [second, ""]];
    const payload = Buffer.from(JSON.stringify({ version: 1, commit: sha, manifest: "", files }));
    assert.throws(() => consumePackage(payload, { commit: sha, digest: digest(payload) }), {
      message: "LAB_PACKAGE_DUPLICATE",
    });
  }
});
