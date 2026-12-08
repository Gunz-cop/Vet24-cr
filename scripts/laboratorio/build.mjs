import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkCredentials, readLabInputs, validateBundle } from "./guard.mjs";
import {
  assertClean, autoloadedHosts, buildEnv, checkServerEnv, externalHosts, installLabAssets, removeIndexNowKeys, scanClient,
} from "./artifact.mjs";

const mode = process.argv[2] ?? "local";
checkCredentials();
const config = readLabInputs(mode);
if (mode === "remote") {
  // Un artefacto remoto debe corresponder a un commit exacto: sin cambios
  // locales, ni siquiera archivos nuevos sin seguimiento.
  const status = spawnSync("git", ["status", "--porcelain"], { encoding: "utf8" });
  assert.equal(status.status, 0, "git status falló");
  assert.equal(status.stdout.trim(), "", "Árbol de trabajo con cambios: el build remoto exige un commit limpio");
}
const configPath = mode === "local" ? "./wrangler.laboratorio.toml" : "./wrangler.laboratorio.remoto.json";
if (mode === "remote") writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");

const pointer = ".wrangler/deploy/config.json";
const previousPointer = existsSync(pointer) ? readFileSync(pointer) : null;
try {
  const { status, error } = spawnSync(process.execPath, [
    "node_modules/astro/bin/astro.mjs", "build", "--config", "astro.config.laboratorio.mjs",
  ], { stdio: "inherit", env: buildEnv(process.env, { VET24_LAB_CONFIG: configPath, WRANGLER_SEND_METRICS: "false" }) });
  if (error) throw error;
  assert.equal(status, 0, "Fallo de compilación");
} finally {
  // Astro registra el último build. Restaurar el puntero evita que Wrangler
  // elija accidentalmente el artefacto lab en un comando productivo existente.
  if (previousPointer) writeFileSync(pointer, previousPointer);
  else rmSync(pointer, { force: true });
}

const dir = "dist-laboratorio";
const server = join(dir, "server");
validateBundle(JSON.parse(readFileSync(join(server, "wrangler.json"), "utf8")), config, server);
const client = join(dir, "client");
rmSync(join(client, "_redirects"), { force: true });
writeFileSync(join(client, "robots.txt"), "User-agent: *\nDisallow: /\n");
for (const relative of [".well-known/api-catalog", "api/readme.md"]) {
  const file = join(client, relative);
  const content = readFileSync(file, "utf8").replaceAll("https://vet24cr.com/", "https://laboratorio.vet24cr.com/");
  writeFileSync(file, content);
}
writeFileSync(join(client, "auth.md"), "# Acceso al laboratorio\n\nEl catálogo del entorno experimental requiere Cloudflare Access y es de solo lectura.\n");

const removedKeys = removeIndexNowKeys(client);
installLabAssets(client);

assertClean(scanClient(client), "Referencias prohibidas en el artefacto experimental");
const serverEnv = checkServerEnv(server);
assert(serverEnv.blocks > 0, "No se encontró el objeto de entorno de Astro: revisar checkServerEnv");
assertClean(serverEnv.problems, "Entorno de build en el bundle de servidor");

const count = (map) => Object.fromEntries([...map].map(([host, files]) => [host, files.size]));
const autoloaded = count(autoloadedHosts(client));
assertClean(Object.keys(autoloaded).map((host) => "carga automática desde " + host),
  "El HTML/CSS experimental no debe cargar recursos de terceros");
const hosts = count(externalHosts(client));
writeFileSync(join(dir, "hosts-externos.json"), JSON.stringify({ carga_automatica: autoloaded, referencias: hosts }, null, 2) + "\n");
console.log("IndexNow retirado:", removedKeys.length ? removedKeys.join(", ") : "(ninguna clave)");
console.log("Hosts externos referenciados:", Object.keys(hosts).length, "(detalle en dist-laboratorio/hosts-externos.json)");
console.log("Configuración efectiva y assets de Vet24CR Laboratorio verificados.");
