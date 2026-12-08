import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "smol-toml";
import { createLabAccess, labRequestAllowed } from "../../src/lib/lab-access.ts";
import { readLabInputs, validateBundle, validateInventory, validateCredentials, validateSource } from "../../scripts/laboratorio/guard.mjs";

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

test("cierra el acceso remoto hasta aprobación y rechaza D1/KV productivos", () => {
  assert.throws(() => readLabInputs("remote"), /not_granted/);
  const candidate = { ...inventory, authorization: "granted", remote: {
    account_id: "f".repeat(32), d1_id: "11111111-1111-4111-8111-111111111111",
    kv_id: "e".repeat(32), access_issuer: "https://fixture.cloudflareaccess.com", access_audience: "d".repeat(64),
  } };
  validateInventory(candidate, production, "remote");
  for (const [key, value] of [
    ["d1_id", production.d1_databases[0].database_id], ["kv_id", production.kv_namespaces[0].id],
    ["access_issuer", "https://vet24cr.com"], ["access_audience", ""],
  ]) assert.throws(() => validateInventory({ ...candidate, remote: { ...candidate.remote, [key]: value } }, production, "remote"));
  assert.throws(() => validateInventory({ ...candidate, hostname: "vet24cr.com" }, production, "remote"));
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
