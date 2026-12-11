import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { getExperimentalProfiles } from "../../src/laboratorio/directorio/provider.ts";
import { toDirectoryEntries } from "../../src/laboratorio/directorio/catalog.ts";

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

test("el directorio y las 30 fichas se prerenderizan y cada resultado enlaza su propia ficha", () => {
  const client = join("dist-laboratorio", "client");
  const directory = readFileSync(join(client, "experimental", "index.html"), "utf8");
  assert.match(directory, /30 sucursales/);
  for (const { href, profile, branch } of toDirectoryEntries(getExperimentalProfiles())) {
    assert.ok(directory.includes(`href="${href}"`), href);
    const html = readFileSync(join(client, href.slice(1), "index.html"), "utf8");
    assert.ok(html.includes(profile.name), href);
    assert.ok(html.includes(branch.name), href);
  }
});

test("el build de producción excluye el índice, sus rutas, sus datos y sus estilos", () => {
  assert.ok(existsSync("dist/client"), "Ejecuta npm run build:no-shorten antes de la prueba");
  assert.ok(!existsSync(join("dist", "client", "experimental")));
  const readArtifacts = (root) => readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile() && /\.(?:html|m?js|css|xml|json)$/.test(file.name));
  for (const root of ["dist/client", "dist/server"]) {
    for (const file of readArtifacts(root)) {
      const path = join(file.parentPath, file.name);
      assert.doesNotMatch(readFileSync(path, "utf8"), /experimental\/fichas|Directorio veterinario experimental|Hospital Demo (?:Cobalto|Albor)|directory-results-list|\.ficha-demo\b/, path);
    }
  }
});
