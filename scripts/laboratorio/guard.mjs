import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "smol-toml";

const source = "wrangler.laboratorio.toml";
const localVars = { LAB_MODE: "local" };
const expected = {
  name: "vet24-cr-laboratorio",
  main: "src/worker-laboratorio.ts",
  compatibility_date: "2026-06-09",
  compatibility_flags: ["nodejs_compat"],
  workers_dev: false,
  preview_urls: false,
  assets: { directory: "./dist-laboratorio", binding: "ASSETS", run_worker_first: true },
  vars: localVars,
  d1_databases: [{
    binding: "DB", database_name: "vet24_db_laboratorio",
    database_id: "00000000-0000-4000-8000-000000000001", migrations_dir: "migrations", remote: false,
  }],
  kv_namespaces: [{ binding: "SESSION", id: "00000000000040008000000000000002", remote: false }],
};
const contract = {
  integration_branch: "laboratorio", worker: expected.name, hostname: "laboratorio.vet24cr.com",
  database: expected.d1_databases[0].database_name, kv: "vet24_sessions_laboratorio",
  access_application: "Vet24CR Laboratorio",
};
const remoteFields = ["access_audience", "access_issuer", "account_id", "d1_id", "kv_id"];
const id32 = /^[a-f0-9]{32}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function validateInventory(inventory, production, mode) {
  const { authorization, remote, ...identities } = inventory;
  assert.deepEqual(identities, contract, "Inventario fuera de LAB-02");
  assert.deepEqual(Object.keys(remote).sort(), remoteFields);
  assert(["local", "remote"].includes(mode), "Modo desconocido");
  if (mode === "local" && authorization === "not_granted") {
    assert(Object.values(remote).every((value) => value === null), "Inventario local con IDs remotos");
    return;
  }
  assert.equal(authorization, "granted", "LAB-02 conserva authorization: not_granted");
  const { account_id, d1_id, kv_id, access_issuer, access_audience } = remote;
  assert(id32.test(account_id) && uuid.test(d1_id) && id32.test(kv_id), "IDs remotos incompletos");
  assert(!production.d1_databases.some((db) => db.database_id.toLowerCase() === d1_id), "D1 productiva");
  assert(!production.kv_namespaces.some((kv) => kv.id.toLowerCase() === kv_id), "KV productivo");
  assert.notEqual(d1_id, expected.d1_databases[0].database_id, "D1 local");
  assert.notEqual(kv_id, expected.kv_namespaces[0].id, "KV local");
  assert(/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(access_issuer), "Emisor Access incorrecto");
  assert(/^[a-f0-9]{64}$/.test(access_audience), "Audiencia Access incorrecta");
  assert.notEqual(access_audience, production.vars?.ACCESS_AUD, "Audiencia productiva");
}

export function validateSource(config) {
  assert.deepEqual(config, expected, "Wrangler local debe declarar únicamente recursos y variables del laboratorio");
}

export function readLabInputs(mode = "local") {
  const config = parse(readFileSync(source, "utf8"));
  const inventory = JSON.parse(readFileSync("docs/laboratorio/inventario.json", "utf8"));
  validateSource(config);
  validateInventory(inventory, parse(readFileSync("wrangler.toml", "utf8")), mode);
  if (mode === "remote") {
    const remote = inventory.remote;
    config.account_id = remote.account_id;
    config.d1_databases[0].database_id = remote.d1_id;
    config.kv_namespaces[0].id = remote.kv_id;
    config.vars = { LAB_MODE: "access", LAB_ACCESS_ISSUER: remote.access_issuer, LAB_ACCESS_AUD: remote.access_audience };
  }
  return config;
}

export function validateCredentials(env, paths) {
  const credential = /^(?:CLOUDFLARE_(?:API_TOKEN|API_KEY|EMAIL)|CF_API_(?:TOKEN|KEY|EMAIL)|WRANGLER_API_TOKEN|GITHUB_(?:TOKEN|API_URL|REPOSITORY_TOKEN|APP_.*)|GH_TOKEN|LINKZIP_.*|TURNSTILE_SECRET_KEY|REPORT_IP_SALT|GOOGLE_(?:APPLICATION_CREDENTIALS|INDEXING_.*)|SMTP_.*|RESEND_API_KEY)$/i;
  const forbidden = [...Object.keys(env).filter((name) => credential.test(name)), ...paths.filter((name) =>
    /^\.dev\.vars(?:\.|$)|^\.env(?:\.|$)/.test(name) && ![".env.ci", ".env.example"].includes(name))];
  assert(forbidden.length === 0, "Credenciales o archivos de entorno prohibidos: " + forbidden.join(", "));
}

const metadata = new Set([
  "configPath", "userConfigPath", "definedEnvironments", "topLevelName", "jsx_factory", "jsx_fragment",
  "rules", "previews", "dev", "no_bundle", "python_modules",
]);
const unexpected = (value) => {
  if (Array.isArray(value)) return value.length > 0;
  if (value && typeof value === "object") return Object.values(value).some(unexpected);
  return value !== undefined && value !== null;
};

export function validateBundle(bundle, config, folder) {
  assert.equal(bundle.main, "entry.mjs");
  assert.equal(bundle.topLevelName, config.name);
  assert.deepEqual(bundle.definedEnvironments, []);
  if (bundle.previews) assert.deepEqual(bundle.previews, { kv_namespaces: [{ binding: "SESSION" }] });
  assert.equal(bundle.no_bundle, true);
  assert.deepEqual(bundle.python_modules, { exclude: ["**/*.pyc"] });
  assert.deepEqual(bundle.assets, { directory: "../client", binding: "ASSETS", run_worker_first: true });
  assert.deepEqual(bundle.d1_databases, [{ ...config.d1_databases[0], migrations_dir: "../../migrations" }]);
  assert(existsSync(resolve(folder, "../../migrations")), "Ruta de migraciones incorrecta");
  for (const field of ["name", "compatibility_date", "compatibility_flags", "workers_dev", "preview_urls",
    "vars", "kv_namespaces", "account_id"]) assert.deepEqual(bundle[field], config[field], field);
  const handled = new Set(["main", "assets", "d1_databases", ...Object.keys(config), ...metadata]);
  for (const [key, value] of Object.entries(bundle)) {
    if (!handled.has(key)) assert(!unexpected(value), "Configuración no permitida: " + key);
  }
}

export function checkCredentials() {
  validateCredentials(process.env, readdirSync("."));
}
