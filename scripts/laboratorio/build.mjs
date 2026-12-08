import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkCredentials, readLabInputs, validateBundle } from "./guard.mjs";

const mode = process.argv[2] ?? "local";
checkCredentials();
const config = readLabInputs(mode);
const configPath = mode === "local" ? "./wrangler.laboratorio.toml" : "./wrangler.laboratorio.remoto.json";
if (mode === "remote") writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");

const pointer = ".wrangler/deploy/config.json";
const previousPointer = existsSync(pointer) ? readFileSync(pointer) : null;
try {
  const { status, error } = spawnSync(process.execPath, [
    "node_modules/astro/bin/astro.mjs", "build", "--config", "astro.config.laboratorio.mjs",
  ], { stdio: "inherit", env: { ...process.env, VET24_LAB_CONFIG: configPath, WRANGLER_SEND_METRICS: "false" } });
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

for (const file of readdirSync(client, { recursive: true, withFileTypes: true })) {
  if (file.isFile() && /\.(?:html|m?js|json|md)$/i.test(file.name)) {
    const body = readFileSync(join(file.parentPath, file.name), "utf8");
    assert(!/https?:\/\/(?:www\.)?linkzip\.uk\b|challenges\.cloudflare\.com\/turnstile|www\.ezojs\.com\/ezoic/i.test(body),
      "Integración externa en artefacto público: " + file.name);
  }
}
console.log("Configuración efectiva y assets de Vet24CR Laboratorio verificados.");
