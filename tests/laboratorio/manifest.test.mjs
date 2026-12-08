// Controles negativos del manifiesto del artefacto (LAB-04.5).
// Cada caso construye un artefacto mínimo en un directorio temporal, introduce
// una sola anomalía y comprueba que buildManifest la rechaza con un mensaje
// que la identifica. Se ejecuta con `node --test tests/laboratorio/manifest.test.mjs`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { UnsafeArtifactError, assertSafeRelative, buildManifest } from "../../scripts/laboratorio/manifest.mjs";

const created = [];
after(() => { for (const dir of created) rmSync(dir, { recursive: true, force: true }); });

function artifact() {
  const base = mkdtempSync(join(tmpdir(), "vet24-manifest-"));
  created.push(base);
  mkdirSync(join(base, "dist-laboratorio/client/sub"), { recursive: true });
  writeFileSync(join(base, "dist-laboratorio/client/index.html"), "<!doctype html>");
  writeFileSync(join(base, "dist-laboratorio/client/sub/a.txt"), "a");
  writeFileSync(join(base, "wrangler.laboratorio.remoto.json"), "{}");
  return base;
}

const rejects = (base, pattern) => assert.throws(() => buildManifest(base), (error) =>
  error instanceof UnsafeArtifactError && pattern.test(error.message));

test("el artefacto limpio produce un manifiesto estable", () => {
  const base = artifact();
  const first = buildManifest(base);
  assert.equal(first, buildManifest(base));
  assert.equal(first.trim().split("\n").length, 3);
});

test("rechaza enlace simbólico a archivo, aunque apunte dentro del artefacto", () => {
  const base = artifact();
  symlinkSync("index.html", join(base, "dist-laboratorio/client/alias.html"));
  rejects(base, /enlace simbólico.*alias\.html/);
});

test("rechaza enlace simbólico a archivo fuera del artefacto", () => {
  const base = artifact();
  writeFileSync(join(base, "secreto.txt"), "fuera");
  symlinkSync(join(base, "secreto.txt"), join(base, "dist-laboratorio/client/fuga.txt"));
  rejects(base, /enlace simbólico.*fuga\.txt/);
});

test("rechaza enlace simbólico a directorio", () => {
  const base = artifact();
  mkdirSync(join(base, "otra"));
  writeFileSync(join(base, "otra/x.txt"), "x");
  symlinkSync(join(base, "otra"), join(base, "dist-laboratorio/client/carpeta"), "dir");
  rejects(base, /enlace simbólico.*carpeta/);
});

test("rechaza que la raíz del artefacto sea un enlace simbólico", () => {
  const base = artifact();
  rmSync(join(base, "dist-laboratorio"), { recursive: true });
  mkdirSync(join(base, "real/client"), { recursive: true });
  writeFileSync(join(base, "real/client/index.html"), "x");
  symlinkSync(join(base, "real"), join(base, "dist-laboratorio"), "dir");
  rejects(base, /raíz dist-laboratorio.*enlace simbólico/);
});

test("rechaza que el config remoto sea un enlace simbólico", () => {
  const base = artifact();
  writeFileSync(join(base, "otro.json"), "{}");
  rmSync(join(base, "wrangler.laboratorio.remoto.json"));
  symlinkSync(join(base, "otro.json"), join(base, "wrangler.laboratorio.remoto.json"));
  rejects(base, /enlace simbólico.*wrangler\.laboratorio\.remoto\.json/);
});

test("rechaza enlaces duros dentro o fuera del artefacto", () => {
  const base = artifact();
  linkSync(join(base, "dist-laboratorio/client/index.html"), join(base, "copia-dura.html"));
  rejects(base, /enlaces duros \(2\).*index\.html/);
});

test("rechaza FIFOs", { skip: process.platform === "win32" && "mkfifo no existe en Windows" }, () => {
  const base = artifact();
  const fifo = spawnSync("mkfifo", [join(base, "dist-laboratorio/client/tuberia")]);
  assert.equal(fifo.status, 0, "mkfifo no disponible");
  rejects(base, /FIFO.*tuberia/);
});

test("rechaza sockets", { skip: process.platform === "win32" && "sockets Unix no disponibles" }, async () => {
  const base = artifact();
  const server = createServer();
  await new Promise((resolve) => server.listen(join(base, "dist-laboratorio/client/s.sock"), resolve));
  try {
    rejects(base, /socket.*s\.sock/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("rechaza dispositivos si el sistema permite crearlos", { skip: process.platform === "win32" }, () => {
  // Crear un nodo de dispositivo exige privilegios; sin ellos se comprueba el
  // clasificador con /dev/null a través de un enlace (rechazado como enlace).
  const base = artifact();
  const made = spawnSync("mknod", [join(base, "dist-laboratorio/client/nulo"), "c", "1", "3"]);
  if (made.status === 0) rejects(base, /dispositivo.*nulo/);
  else {
    symlinkSync("/dev/null", join(base, "dist-laboratorio/client/nulo"));
    rejects(base, /enlace simbólico.*nulo/);
  }
});

test("rechaza nombres con salto de línea u otros caracteres de control", { skip: process.platform === "win32" }, () => {
  const base = artifact();
  writeFileSync(join(base, "dist-laboratorio/client/falso\n0000  wrangler.json"), "x");
  rejects(base, /caracteres de control/);
});

test("rechaza nombres con barra invertida", { skip: process.platform === "win32" }, () => {
  const base = artifact();
  writeFileSync(join(base, "dist-laboratorio/client/a\\..\\b"), "x");
  rejects(base, /barra invertida/);
});

test("valida rutas relativas seguras", () => {
  for (const bad of ["", "/etc/passwd", "C:/x", "a/../b", "a//b", "./a", "a/.", "a\\b", "a\u0000b", "a\rb", "a\u007fb"]) {
    assert.throws(() => assertSafeRelative(bad), UnsafeArtifactError, JSON.stringify(bad));
  }
  for (const good of ["dist-laboratorio/client/index.html", "dist-laboratorio/_astro/a.b-c_D.js", "wrangler.laboratorio.remoto.json"]) {
    assert.doesNotThrow(() => assertSafeRelative(good));
  }
});
