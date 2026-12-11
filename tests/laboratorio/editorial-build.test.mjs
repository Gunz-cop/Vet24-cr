import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

test("el panel y su código solo se empaquetan en el build experimental", () => {
  const route = join("experimental", "editorial", "index.html");
  const lab = readFileSync(join("dist-laboratorio", "client", route), "utf8");
  assert.match(lab, /<h1>Panel editorial<\/h1>/);
  assert.match(lab, /noindex, nofollow, noarchive/);
  assert.match(lab, /<template id="panel-data">/);
  assert.ok(existsSync("dist/client"), "Ejecuta npm run build:no-shorten antes de la prueba");
  assert.ok(!existsSync(join("dist", "client", route)));
  for (const root of ["dist/client", "dist/server"]) {
    const files = readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((file) => file.isFile() && /\.(?:html|m?js|css|xml|json)$/.test(file.name));
    for (const file of files) {
      const path = join(file.parentPath, file.name);
      assert.doesNotMatch(readFileSync(path, "utf8"), /experimental\/editorial\b|vet24\.editorial\.v1:|vet24cr-decisiones-simuladas\.json/, path);
    }
  }
});
