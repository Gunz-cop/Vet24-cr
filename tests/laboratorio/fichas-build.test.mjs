import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const route = "experimental/fichas";
const scenarios = [
  "hospital-cobalto", "veterinaria-lumen", "guardia-orbita",
  "red-prisma", "red-prisma/sur", "consulta-nube", "clinica-faro",
];

test("el build experimental prerenderiza el índice, las seis fichas y la sede secundaria", () => {
  const client = join("dist-laboratorio", "client", route);
  for (const path of ["", ...scenarios]) {
    const html = readFileSync(join(client, path, "index.html"), "utf8");
    assert.match(html, /Demostración con datos ficticios[.]/);
  }
});

test("el build de producción excluye el índice, sus rutas, sus datos y sus estilos", () => {
  assert.ok(existsSync("dist/client"), "Ejecuta npm run build:no-shorten antes de la prueba");
  assert.ok(!existsSync(join("dist", "client", route)));
  const readArtifacts = (root) => readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile() && /\.(?:html|m?js|css|xml|json)$/.test(file.name));
  for (const root of ["dist/client", "dist/server"]) {
    for (const file of readArtifacts(root)) {
      const path = join(file.parentPath, file.name);
      assert.doesNotMatch(readFileSync(path, "utf8"), /experimental\/fichas|Hospital Demo Cobalto|\.ficha-demo\b/, path);
    }
  }
});
