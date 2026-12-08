import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "smol-toml";
import { consumePackage, preparePackage, verifyMaterialized } from "../../scripts/laboratorio/package.mjs";

const commit = "a".repeat(40);
const source = "wrangler.laboratorio.toml";
const server = "dist-laboratorio/server";
const entry = server + "/entry.mjs";
const effective = server + "/wrangler.json";

function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), "vet24-package-test-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  for (const dir of [server, "dist-laboratorio/client", "migrations"]) mkdirSync(join(base, dir), { recursive: true });
  copyFileSync(source, join(base, source));
  const config = parse(readFileSync(join(base, source), "utf8"));
  writeFileSync(join(base, effective), JSON.stringify({
    ...config,
    main: "entry.mjs",
    topLevelName: config.name,
    definedEnvironments: [],
    no_bundle: true,
    python_modules: { exclude: ["**/*.pyc"] },
    assets: { ...config.assets, directory: "../client" },
    d1_databases: [{ ...config.d1_databases[0], migrations_dir: "../../migrations" }],
  }));
  const js = 'Object.assign({ASSETS_PREFIX:void 0, BASE_URL:"/", DEV:false, MODE:"production",'
    + ' PROD:true, SITE:"https://laboratorio.vet24cr.com", SSR:true, PUBLIC_VET24_LAB:true,'
    + ' PUBLIC_VET24_LAB_SHA:"' + commit + '", PUBLIC_VET24_LAB_DIRTY:false}, {});';
  writeFileSync(join(base, entry), js + "\n" + js);
  writeFileSync(join(base, "dist-laboratorio/client/index.html"), "synthetic fixture");
  writeFileSync(join(base, "migrations/0001.sql"), "SELECT 1;");
  return base;
}

test("el simulador consume exclusivamente los bytes aprobados", (t) => {
  const base = fixture(t);
  const { payload, approval } = preparePackage(base, commit);
  const original = consumePackage(payload, approval);
  assert.equal(original.result, "LAB_SIMULATED_PUBLISH_OK");
  writeFileSync(join(base, entry), "synthetic replacement");
  rmSync(join(base, effective));
  assert.deepEqual(consumePackage(payload, approval), original);
  assert.throws(() => consumePackage(Buffer.concat([payload, Buffer.from(" ")]), approval), /LAB_PACKAGE_DIGEST/);
  assert.throws(() => consumePackage(payload, { ...approval, commit: "b".repeat(40) }), /LAB_PACKAGE_IDENTITY/);
});

test("la verificación materializada detecta edición, sustitución, eliminación y cambio de config", (t) => {
  const changes = [
    (base) => writeFileSync(join(base, entry), "edited"),
    (base) => {
      writeFileSync(join(base, "replacement"), "replacement");
      renameSync(join(base, "replacement"), join(base, entry));
    },
    (base) => rmSync(join(base, entry)),
    (base) => writeFileSync(join(base, effective), "{}"),
  ];
  for (const change of changes) {
    const base = fixture(t);
    const { payload } = preparePackage(base, commit);
    const { manifest } = JSON.parse(payload);
    change(base);
    assert.throws(() => verifyMaterialized(base, manifest, commit), /LAB_PACKAGE_MATERIALIZED_DIGEST/);
  }
});

test("un paquete con configuración ajena al laboratorio falla incluso con digest coincidente", (t) => {
  const base = fixture(t);
  const config = JSON.parse(readFileSync(join(base, effective), "utf8"));
  config.main = "different.mjs";
  writeFileSync(join(base, effective), JSON.stringify(config));
  const { payload, approval } = preparePackage(base, commit);
  assert.throws(() => consumePackage(payload, approval), /LAB_PACKAGE_CONFIG/);
});

test("el decodificador rechaza registros repetidos aunque el digest coincida", (t) => {
  const { payload, approval } = preparePackage(fixture(t), commit);
  const data = JSON.parse(payload);
  data.files.splice(1, 0, data.files[0]);
  const changed = Buffer.from(JSON.stringify(data));
  const digest = createHash("sha256").update(changed).digest("hex");
  assert.throws(() => consumePackage(changed, { ...approval, digest }), /LAB_PACKAGE_PATH/);
});
