import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Manifiesto SHA-256 del artefacto del laboratorio: `<hash>  <ruta relativa>` por archivo, ordenado
// por ruta con barras normales. Uso: `node scripts/laboratorio/manifest.mjs write|check <manifiesto>`.
// Cubre `dist-laboratorio` y el config remoto efectivo. No lee credenciales ni toca la red.
const roots = ["dist-laboratorio", "wrangler.laboratorio.remoto.json"];
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

export function listFiles(base = ".") {
  const out = [];
  for (const root of roots) {
    const path = join(base, root);
    if (root.endsWith(".json")) { out.push(root); continue; }
    for (const entry of readdirSync(path, { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) out.push(join(root, join(entry.parentPath, entry.name).slice(path.length + 1)).replaceAll("\\", "/"));
    }
  }
  return out.sort();
}

export function buildManifest(base = ".") {
  return listFiles(base).map((file) => `${sha(join(base, file))}  ${file}`).join("\n") + "\n";
}

if (process.argv[1]?.endsWith("manifest.mjs")) {
  const [action, target] = process.argv.slice(2);
  assert(["write", "check"].includes(action) && target, "Uso: manifest.mjs write|check <manifiesto>");
  const current = buildManifest();
  if (action === "write") {
    writeFileSync(target, current);
    console.log(`Manifiesto escrito: ${current.trim().split("\n").length} archivos. SHA-256 del manifiesto: ${createHash("sha256").update(current).digest("hex")}`);
  } else {
    assert.equal(current, readFileSync(target, "utf8"), "El artefacto difiere del manifiesto revisado");
    console.log("El artefacto coincide con el manifiesto revisado.");
  }
}
