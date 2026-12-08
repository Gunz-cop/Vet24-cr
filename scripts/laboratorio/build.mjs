import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expectedEnvBlocks } from "./server-env.mjs";
import { LabDiagnostic, runLab } from "./diagnostics.mjs";
import { checkCredentials, readLabInputs, validateBundle } from "./guard.mjs";
import {
  assertClean, autoloadedHosts, buildEnv, checkServerEnv, installLabAssets, removeIndexNowKeys, scanClient,
} from "./artifact.mjs";

runLab(() => {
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
    ], { stdio: "ignore", env: buildEnv(process.env, { VET24_LAB_CONFIG: configPath, WRANGLER_SEND_METRICS: "false" }) });
    if (error) throw error;
    if (status !== 0) throw new LabDiagnostic("LAB_ASTRO_BUILD");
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

  removeIndexNowKeys(client);
  installLabAssets(client);

  assertClean(scanClient(client), "LAB_CLIENT_ISOLATION");
  const serverEnv = checkServerEnv(server);
  if (serverEnv.blocks !== expectedEnvBlocks) throw new LabDiagnostic("LAB_ENV_BLOCK_COUNT");
  assertClean(serverEnv.problems, "LAB_SERVER_ENV");
  assertClean([...autoloadedHosts(client)], "LAB_CLIENT_AUTOLOAD");
  const canary = process.env.VET24_LAB_CANARY;
  if (canary) {
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (entry.isFile() && readFileSync(join(entry.parentPath, entry.name)).includes(canary)) {
        throw new LabDiagnostic("LAB_ARTIFACT_CANARY");
      }
    }
  }
  console.log("LAB_BUILD_OK");
});
