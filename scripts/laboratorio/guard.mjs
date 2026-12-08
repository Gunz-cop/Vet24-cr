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
const remoteFields = ["access_audience", "access_issuer", "account_id", "d1_id", "kv_id", "production_effective"];
const id32 = /^[a-f0-9]{32}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const audience = /^[a-f0-9]{64}$/;
const productionFields = ["access_audiences", "account_id", "d1_ids", "kv_ids", "version_ids", "worker"];

function validateIds(values, pattern, label) {
  assert(Array.isArray(values) && values.length > 0 && values.every((id) =>
    typeof id === "string" && pattern.test(id)), "Inventario efectivo incompleto: " + label);
}

export function validateInventory(inventory, production, mode) {
  const { authorization, lab_deployment_authorization, remote, ...identities } = inventory;
  assert.deepEqual(identities, contract, "Inventario fuera de LAB-02");
  assert.deepEqual(Object.keys(remote).sort(), remoteFields);
  assert(["local", "remote"].includes(mode), "Modo desconocido");
  assert.equal(authorization, "not_granted", "La autorización del motor debe permanecer en not_granted");
  assert(["granted", "not_granted"].includes(lab_deployment_authorization), "Valor de lab_deployment_authorization desconocido");
  // Con la autorización denegada, el build remoto nunca procede. El inventario puede ir vacío o,
  // si ya se preparó, completo y cotejado con producción (se valida igual que uno autorizado).
  if (mode === "remote") assert.equal(lab_deployment_authorization, "granted", "lab_deployment_authorization: not_granted");
  if (lab_deployment_authorization === "not_granted" && Object.values(remote).every((value) => value === null)) return;
  const { account_id, d1_id, kv_id, access_issuer, access_audience, production_effective } = remote;
  assert(id32.test(account_id) && uuid.test(d1_id) && id32.test(kv_id), "IDs remotos incompletos");
  assert.notEqual(d1_id, expected.d1_databases[0].database_id, "D1 local");
  assert.notEqual(kv_id, expected.kv_namespaces[0].id, "KV local");
  assert(/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(access_issuer), "Emisor Access incorrecto");
  assert(audience.test(access_audience), "Audiencia Access incorrecta");

  assert(production_effective, "Falta captura de bindings efectivos de producción");
  assert.deepEqual(Object.keys(production_effective).sort(), productionFields);
  assert.equal(production_effective.worker, production.name, "Worker de la captura de producción");
  assert.equal(production_effective.account_id, account_id, "Cuenta de producción y laboratorio distinta");
  validateIds(production_effective.version_ids, uuid, "versiones activas");
  validateIds(production_effective.d1_ids, uuid, "D1");
  validateIds(production_effective.kv_ids, id32, "KV");
  validateIds(production_effective.access_audiences, audience, "Access");
  const productionD1 = [...production_effective.d1_ids, ...production.d1_databases.map((db) => db.database_id)];
  const productionKV = [...production_effective.kv_ids, ...production.kv_namespaces.map((kv) => kv.id)];
  const productionAudiences = [...production_effective.access_audiences, production.vars?.ACCESS_AUD ?? ""];
  assert(!productionD1.some((id) => id.toLowerCase() === d1_id), "D1 productiva");
  assert(!productionKV.some((id) => id.toLowerCase() === kv_id), "KV productivo");
  assert(!productionAudiences.some((id) => id.toLowerCase() === access_audience), "Audiencia productiva");
}

export function validateSource(config) {
  assert.deepEqual(config, expected, "Wrangler local debe declarar únicamente recursos y variables del laboratorio");
}

export function resolveLabConfig(mode, sourceConfig, inventory, production) {
  validateSource(sourceConfig);
  validateInventory(inventory, production, mode);
  const config = structuredClone(sourceConfig);
  if (mode === "remote") {
    const remote = inventory.remote;
    config.account_id = remote.account_id;
    config.d1_databases[0].database_id = remote.d1_id;
    config.kv_namespaces[0].id = remote.kv_id;
    config.vars = { LAB_MODE: "access", LAB_ACCESS_ISSUER: remote.access_issuer, LAB_ACCESS_AUD: remote.access_audience };
  }
  return config;
}

export function readLabInputs(mode = "local") {
  return resolveLabConfig(mode, parse(readFileSync(source, "utf8")),
    JSON.parse(readFileSync("docs/laboratorio/inventario.json", "utf8")),
    parse(readFileSync("wrangler.toml", "utf8")));
}

export function validateRemoteFiles(config, remoteConfig, bundle, folder) {
  assert.deepEqual(remoteConfig, config, "Configuración remota distinta del inventario aprobado");
  validateBundle(bundle, config, folder);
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
