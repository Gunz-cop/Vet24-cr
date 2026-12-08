import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Manifiesto SHA-256 del artefacto del laboratorio: `<hash>  <ruta relativa>` por archivo, ordenado
// por ruta con barras normales. Uso: `node scripts/laboratorio/manifest.mjs write|check <manifiesto>`.
// Cubre `dist-laboratorio` y el config remoto efectivo. No lee credenciales ni toca la red.
//
// Endurecimiento (LAB-04.5): el manifiesto solo describe archivos regulares con un único enlace y
// rutas seguras. Rechaza enlaces simbólicos (a archivo o a carpeta, incluida la raíz), enlaces
// duros, FIFOs, sockets, dispositivos y nombres con `..`, barras invertidas, rutas absolutas o
// caracteres de control (un salto de línea en un nombre falsearía las líneas del manifiesto).
// Cada archivo se inspecciona con lstat antes de leerlo, sin seguir enlaces.
export const roots = ["dist-laboratorio", "wrangler.laboratorio.remoto.json"];

export class UnsafeArtifactError extends Error {
  constructor(message) {
    super(message);
    this.name = "UnsafeArtifactError";
  }
}

const unsafe = (condition, message) => { if (condition) throw new UnsafeArtifactError(message); };

function kind(stats) {
  if (stats.isSymbolicLink()) return "enlace simbólico";
  if (stats.isFIFO()) return "FIFO";
  if (stats.isSocket()) return "socket";
  if (stats.isBlockDevice() || stats.isCharacterDevice()) return "dispositivo";
  if (stats.isDirectory()) return "directorio";
  if (stats.isFile()) return "archivo";
  return "tipo desconocido";
}

export function assertSafeRelative(path) {
  const shown = JSON.stringify(path);
  unsafe(typeof path !== "string" || path.length === 0, "Ruta vacía");
  // eslint-disable-next-line no-control-regex
  unsafe(/[\u0000-\u001f\u007f]/.test(path), "Ruta con caracteres de control: " + shown);
  unsafe(path.includes("\\"), "Ruta con barra invertida: " + shown);
  unsafe(path.startsWith("/") || /^[A-Za-z]:/.test(path), "Ruta absoluta: " + shown);
  unsafe(path.split("/").some((part) => part === "" || part === "." || part === ".."), "Ruta con segmentos inseguros: " + shown);
}

function assertRegularFile(full, relative) {
  const stats = lstatSync(full);
  unsafe(!stats.isFile(), `No es un archivo regular (${kind(stats)}): ${JSON.stringify(relative)}`);
  unsafe(stats.nlink > 1, `Archivo con enlaces duros (${stats.nlink}): ${JSON.stringify(relative)}`);
}

function walk(base, relative, out) {
  for (const entry of readdirSync(join(base, relative), { withFileTypes: true })) {
    const child = relative + "/" + entry.name;
    assertSafeRelative(child);
    const stats = lstatSync(join(base, child));
    if (stats.isDirectory()) walk(base, child, out);
    else {
      assertRegularFile(join(base, child), child);
      out.push(child);
    }
  }
}

export function listFiles(base = ".", selectedRoots = roots, rootFiles = ["wrangler.laboratorio.remoto.json"]) {
  const out = [];
  for (const root of selectedRoots) {
    assertSafeRelative(root);
    const stats = lstatSync(join(base, root));
    if (rootFiles.includes(root)) {
      assertRegularFile(join(base, root), root);
      out.push(root);
      continue;
    }
    unsafe(!stats.isDirectory(), `La raíz ${root} debe ser un directorio real (${kind(stats)})`);
    walk(base, root, out);
  }
  // Orden por puntos de código: independiente de la configuración regional.
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function sha(full, relative) {
  // Segunda comprobación inmediatamente antes de leer: estrecha la ventana entre listar y leer.
  assertRegularFile(full, relative);
  return createHash("sha256").update(readFileSync(full)).digest("hex");
}

export function buildManifest(base = ".") {
  return listFiles(base).map((file) => `${sha(join(base, file), file)}  ${file}`).join("\n") + "\n";
}

if (process.argv[1]?.endsWith("manifest.mjs")) {
  const [action, target] = process.argv.slice(2);
  assert(["write", "check"].includes(action) && target, "Uso: manifest.mjs write|check <manifiesto>");
  const current = buildManifest();
  if (action === "write") {
    writeFileSync(target, current);
    console.log(`Manifiesto escrito: ${current.trim().split("\n").length} archivos. SHA-256 del manifiesto: ${createHash("sha256").update(current).digest("hex")}`);
  } else {
    const reviewed = lstatSync(target);
    assert(reviewed.isFile(), "El manifiesto revisado debe ser un archivo regular");
    assert(current === readFileSync(target, "utf8"), "El artefacto difiere del manifiesto revisado");
    console.log("El artefacto coincide con el manifiesto revisado.");
  }
}
