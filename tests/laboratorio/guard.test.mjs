import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "smol-toml";
import { createLabAccess, labRequestAllowed } from "../../src/lib/lab-access.ts";
import { runProposalRunner } from "../../src/lib/admin/proposal-runner.ts";
import { buildManifest } from "../../scripts/laboratorio/manifest.mjs";
import { readLabInputs, resolveLabConfig, validateRemoteFiles, validateBundle, validateInventory, validateCredentials, validateSource } from "../../scripts/laboratorio/guard.mjs";

const inventory = JSON.parse(readFileSync("docs/laboratorio/inventario.json", "utf8"));
const production = parse(readFileSync("wrangler.toml", "utf8"));
const local = readLabInputs();
const alias = (host) => new Request("https://" + host + "/favicon.svg", {
  headers: { "Cf-Access-Jwt-Assertion": "fixture" },
});

test("rechaza configuración productiva, alias, cron y bindings adicionales", () => {
  assert.throws(() => validateSource(production));
  for (const edit of [
    { workers_dev: true }, { preview_urls: true }, { name: "vet24-cr" },
    { routes: [{ pattern: "vet24cr.com", custom_domain: true }] },
    { triggers: { crons: ["* * * * *"] } }, { send_email: [{ name: "EMAIL" }] },
    { services: [{ binding: "UPSTREAM", service: "vet24-cr" }] },
    { vars: { ...local.vars, GITHUB_TOKEN: "fixture" } },
    { d1_databases: production.d1_databases }, { kv_namespaces: production.kv_namespaces },
  ]) assert.throws(() => validateSource({ ...local, ...edit }));
});

const candidate = { ...inventory, lab_deployment_authorization: "granted", remote: {
  account_id: "f".repeat(32), d1_id: "11111111-1111-4111-8111-111111111111",
  kv_id: "e".repeat(32), access_issuer: "https://fixture.cloudflareaccess.com", access_audience: "d".repeat(64),
  production_effective: {
    account_id: "f".repeat(32), worker: "vet24-cr",
    version_ids: ["22222222-2222-4222-8222-222222222222"],
    d1_ids: ["33333333-3333-4333-8333-333333333333"],
    kv_ids: ["b".repeat(32)], access_audiences: ["c".repeat(64)],
  },
} };

test("distingue despliegue experimental de autorización del motor", () => {
  assert.throws(() => resolveLabConfig("remote", local, { ...inventory, lab_deployment_authorization: "not_granted" }, production),
    /lab_deployment_authorization: not_granted/);
  validateInventory(candidate, production, "remote");
  assert.deepEqual(resolveLabConfig("local", local, candidate, production), local);
  for (const mode of ["local", "remote"]) {
    assert.throws(() => validateInventory({ ...candidate, authorization: "granted" }, production, mode), /autorización del motor/);
  }
  assert.throws(() => validateInventory({ ...candidate, lab_deployment_authorization: "not_granted" }, production, "remote"));
  assert.throws(() => validateInventory({ ...candidate, remote: { ...candidate.remote, production_effective: null } }, production, "remote"), /bindings efectivos/);
});

test("un inventario remoto preparado sin autorización se valida pero nunca compila en remoto", () => {
  assert.equal(inventory.authorization, "not_granted");
  const prepared = { ...inventory, lab_deployment_authorization: "not_granted" };
  validateInventory(prepared, production, "local");
  assert.deepEqual(resolveLabConfig("local", local, prepared, production), local);
  assert.throws(() => validateInventory(prepared, production, "remote"), /lab_deployment_authorization: not_granted/);
  assert.throws(() => validateInventory({ ...inventory, lab_deployment_authorization: "otro" }, production, "local"), /desconocido/);
  // Un inventario a medias o que choque con producción se rechaza aunque siga sin autorizar.
  const { production_effective: effective } = inventory.remote;
  for (const edit of [
    { d1_id: null }, { production_effective: null },
    { d1_id: effective.d1_ids[0] }, { kv_id: effective.kv_ids[0] },
    { access_audience: effective.access_audiences[1] }, { account_id: "0".repeat(32) },
  ]) assert.throws(() => validateInventory({ ...prepared, remote: { ...prepared.remote, ...edit } }, production, "local"));
});

test("rechaza IDs efectivos de producción aunque difieran del TOML versionado", () => {
  const effective = candidate.remote.production_effective;
  for (const [key, value] of [
    ["d1_id", production.d1_databases[0].database_id], ["kv_id", production.kv_namespaces[0].id],
    ["d1_id", effective.d1_ids[0]], ["kv_id", effective.kv_ids[0]],
    ["access_audience", effective.access_audiences[0]], ["account_id", "0".repeat(32)],
    ["access_issuer", "https://vet24cr.com"], ["access_audience", ""],
  ]) assert.throws(() => validateInventory({ ...candidate, remote: { ...candidate.remote, [key]: value } }, production, "remote"));
  assert.throws(() => validateInventory({ ...candidate, hostname: "vet24cr.com" }, production, "remote"));
  assert.throws(() => validateInventory({ ...candidate, remote: { ...candidate.remote,
    production_effective: { ...effective, d1_ids: [] },
  } }, production, "remote"), /Inventario efectivo incompleto/);
});

test("vuelve a validar ambos archivos de despliegue contra el inventario aprobado", () => {
  const folder = "dist-laboratorio/server";
  const config = resolveLabConfig("remote", local, candidate, production);
  const generated = JSON.parse(readFileSync(folder + "/wrangler.json", "utf8"));
  const bundle = { ...generated, account_id: config.account_id, vars: config.vars, kv_namespaces: config.kv_namespaces,
    d1_databases: [{ ...config.d1_databases[0], migrations_dir: "../../migrations" }] };
  validateRemoteFiles(config, config, bundle, folder);
  for (const edit of [
    { d1_databases: [{ ...bundle.d1_databases[0], database_id: "44444444-4444-4444-8444-444444444444" }] },
    { kv_namespaces: [{ ...bundle.kv_namespaces[0], id: "6".repeat(32) }] },
    { account_id: "2".repeat(32) },
    { routes: [{ pattern: "otro.vet24cr.com", custom_domain: true }] },
    { services: [{ binding: "ENGINE", service: "vet24-cr" }] },
    { triggers: { crons: ["* * * * *"] } },
    { vars: { ...config.vars, GITHUB_TOKEN: "synthetic", ADMIN_ENABLED: "true" } },
  ]) {
    assert.throws(() => validateRemoteFiles(config, { ...config, ...edit }, bundle, folder));
    assert.throws(() => validateRemoteFiles(config, config, { ...bundle, ...edit }, folder));
  }
});

test("el motor real omite todas las operaciones con la configuración experimental autorizada", async () => {
  const config = resolveLabConfig("remote", local, candidate, production);
  assert.deepEqual(Object.keys(config.vars).sort(), ["LAB_ACCESS_AUD", "LAB_ACCESS_ISSUER", "LAB_MODE"]);
  const blocked = () => assert.fail("El motor intentó tocar D1 o GitHub");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = blocked;
  try {
    assert.deepEqual(await runProposalRunner({ ...config.vars, DB: { prepare: blocked, batch: blocked } }),
      { processed: 0, skipped: true, reason: "CONFIG_MISSING" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rechaza credenciales heredadas y archivos de dotenv locales", () => {
  for (const name of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_API_KEY", "GITHUB_TOKEN", "LINKZIP_API_KEY", "RESEND_API_KEY"]) {
    assert.throws(() => validateCredentials({ [name]: "fixture" }, []), RegExp(name));
  }
  for (const path of [".env", ".env.production.local", ".dev.vars", ".dev.vars.laboratorio"]) {
    assert.throws(() => validateCredentials({}, [path]));
  }
  validateCredentials({ CLOUDFLARE_ACCOUNT_ID: "no-secret" }, [".env.ci"]);
});

test("rechaza capacidades añadidas al artefacto generado", () => {
  const folder = "dist-laboratorio/server";
  const generated = JSON.parse(readFileSync(folder + "/wrangler.json", "utf8"));
  validateBundle(generated, local, folder);
  for (const edit of [
    { send_email: [{ name: "EMAIL" }] }, { services: [{ binding: "UPSTREAM" }] },
    { d1_databases: production.d1_databases }, { triggers: { crons: ["* * * * *"] } },
    { vars: { ...local.vars, TURNSTILE_SECRET_KEY: "fixture" } },
    { workers_dev: true }, { preview_urls: true },
    { assets: { ...generated.assets, run_worker_first: false } },
  ]) assert.throws(() => validateBundle({ ...generated, ...edit }, local, folder));
});

test("Access exige origen y JWT en toda ruta, incluidos los assets", async () => {
  const valid = async (token) => token === "fixture";
  assert.equal(await labRequestAllowed(alias("laboratorio.vet24cr.com"), "access", valid), true);
  for (const host of ["vet24cr.com", "foo.workers.dev", "preview-1.foo.workers.dev", "laboratorio.vet24cr.com.example.test"]) {
    assert.equal(await labRequestAllowed(alias(host), "access", valid), false);
    assert.equal(await labRequestAllowed(alias(host), "local", valid), false);
  }
  assert.equal(await labRequestAllowed(new Request("https://laboratorio.vet24cr.com/"), "access", valid), false);
  assert.equal(await labRequestAllowed(alias("laboratorio.vet24cr.com"), "access", async () => { throw new Error("JWT"); }), false);
  assert.equal(await labRequestAllowed(alias("laboratorio.vet24cr.com"), "access", null), false);
  assert.equal(await labRequestAllowed(alias("127.0.0.1"), "local"), true);
  assert.equal(await labRequestAllowed(alias("127.0.0.1"), undefined), false);
  assert.equal(createLabAccess("https://vet24cr.com", "a".repeat(64)), null);
});


test("valida la firma RS256, el emisor, la audiencia y la vigencia de Access", async () => {
  const { exportJWK, generateKeyPair, SignJWT } = await import("jose");
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const issuer = "https://fixture.cloudflareaccess.com";
  const audience = "a".repeat(64);
  const jwk = { ...await exportJWK(publicKey), kid: "lab-test", alg: "RS256" };
  const verify = createLabAccess(issuer, audience, async (url) => {
    assert.equal(String(url), issuer + "/cdn-cgi/access/certs");
    return Response.json({ keys: [jwk] });
  });

  const token = (aud, iss, exp) => new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: "lab-test" })
    .setIssuer(iss).setAudience(aud).setSubject("synthetic-user").setIssuedAt().setExpirationTime(exp)
    .sign(privateKey);
  assert.equal(await verify(await token(audience, issuer, "5m")), true);
  await assert.rejects(verify(await token("b".repeat(64), issuer, "5m")));
  await assert.rejects(verify(await token(audience, "https://otro.cloudflareaccess.com", "5m")));
  await assert.rejects(verify(await token(audience, issuer, "1 second ago")));
});

test("el manifiesto SHA-256 es determinista, ordenado y detecta cualquier cambio", () => {
  const base = mkdtempSync(join(tmpdir(), "lab-manifest-"));
  mkdirSync(join(base, "dist-laboratorio/client/sub"), { recursive: true });
  writeFileSync(join(base, "dist-laboratorio/client/b.txt"), "b");
  writeFileSync(join(base, "dist-laboratorio/client/sub/a.txt"), "a");
  writeFileSync(join(base, "wrangler.laboratorio.remoto.json"), "{}");
  const first = buildManifest(base);
  assert.equal(first, buildManifest(base));
  assert.deepEqual(first.trim().split("\n").map((line) => line.split("  ")[1]), [
    "dist-laboratorio/client/b.txt", "dist-laboratorio/client/sub/a.txt", "wrangler.laboratorio.remoto.json",
  ]);
  assert.match(first, /^[a-f0-9]{64} {2}dist-laboratorio\/client\/b\.txt$/m);
  writeFileSync(join(base, "dist-laboratorio/client/b.txt"), "c");
  assert.notEqual(first, buildManifest(base));
});
