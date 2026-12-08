// Controles del postproceso del artefacto experimental (LAB-04.5).
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  assertClean, autoloadedHosts, buildEnv, checkServerEnv, externalHosts, removeIndexNowKeys, scanClient,
} from "../../scripts/laboratorio/artifact.mjs";

const created = [];
after(() => { for (const dir of created) rmSync(dir, { recursive: true, force: true }); });
function folder(files) {
  const base = mkdtempSync(join(tmpdir(), "vet24-artifact-"));
  created.push(base);
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(base, name, ".."), { recursive: true });
    writeFileSync(join(base, name), body);
  }
  return base;
}

test("buildEnv conserva solo variables de sistema y descarta credenciales, `_` y nombres cortos como CI", () => {
  const env = buildEnv({ PATH: "/bin", HOME: "/h", _: "/usr/bin/env", CI: "true", TZ: "UTC", LANG: "C", CLOUDFLARE_API_TOKEN: "x", GITHUB_TOKEN: "y",
    REPORT_IP_SALT: "z", PUBLIC_ALGO: "p", HTTPS_PROXY: "fixture", https_proxy: "fixture", NODE_OPTIONS: "fixture" }, { VET24_LAB_CONFIG: "c" });
  assert.deepEqual(env, { PATH: "/bin", HOME: "/h", VET24_LAB_CONFIG: "c", CLOUDFLARE_CF_FETCH_ENABLED: "false" });
});

test("retira solo claves IndexNow (archivo raíz cuyo contenido es su nombre)", () => {
  const base = folder({
    "abcdEFGH1234.txt": "abcdEFGH1234\n", "robots.txt": "User-agent: *", "notas-largas.txt": "otra cosa",
    "sub/abcdEFGH9999.txt": "abcdEFGH9999",
  });
  assert.deepEqual(removeIndexNowKeys(base), ["abcdEFGH1234.txt"]);
  assert(!existsSync(join(base, "abcdEFGH1234.txt")));
  assert(existsSync(join(base, "robots.txt")) && existsSync(join(base, "notas-largas.txt")));
  assert(existsSync(join(base, "sub/abcdEFGH9999.txt")), "solo la raíz");
});

test("scanClient detecta origen productivo e integraciones prohibidas", () => {
  const clean = folder({
    "index.html": '<a href="https://laboratorio.vet24cr.com/">lab</a><a href="https://www.ezoic.com/privacy/">política</a>',
  });
  assert.deepEqual(scanClient(clean), []);
  const dirty = folder({
    "a.html": '<link rel="canonical" href="https://vet24cr.com/blog/">',
    "b.html": '<link href="https://fonts.googleapis.com/css2?family=Outfit">',
    "c.js": 'fetch("https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js")',
    "d.html": '<script src="https://www.ezojs.com/ezoic/sa.min.js"></script>',
    "e.json": '{"u":"https://api.indexnow.org/indexnow"}',
    "f.html": '<a href="https://linkzip.uk/x">x</a>',
    "g.html": '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script>',
  });
  const found = scanClient(dirty).sort();
  assert.deepEqual(found, [
    "Ezoic (scripts): d.html", "Google Fonts: b.html", "IndexNow: e.json", "Linkzip: f.html",
    "Turnstile: g.html", "jsDelivr: c.js", "origen productivo: a.html",
  ]);
});

test("autoloadedHosts separa cargas automáticas de enlaces navegables", () => {
  const base = folder({
    "index.html": '<a href="https://waze.com/ul">ruta</a><img src="https://images.example.com/a.png">'
      + '<link rel="canonical" href="https://laboratorio.vet24cr.com/"><link rel="stylesheet" href="https://cdn.example.org/x.css">',
    "s.css": ".a{background:url('https://img.example.net/b.png')}",
  });
  assert.deepEqual([...autoloadedHosts(base).keys()], ["cdn.example.org", "images.example.com", "img.example.net"]);
  assert(externalHosts(base).has("waze.com"));
});

test("checkServerEnv rechaza variables del entorno de build inlineadas", () => {
  const ok = folder({ "chunks/a.mjs": 'if (Object.assign({\n "ASSETS_PREFIX": void 0,\n "SSR": true\n}, {})?.PROD) x();' });
  assert.deepEqual(checkServerEnv(ok), { blocks: 1, problems: [] });
  const marker = "vet24-synthetic-env-marker";
  const invalid = folder({ "chunks/a.mjs": "Object.assign({ASSETS_PREFIX:void 0, SSR:true}, {});"
    + "Object['assign'](({ SSR:true, ['ASSETS_PREFIX']:void 0, MODE:'" + marker + "' }),"
    + " { extra: '" + marker + "' });" });
  const { blocks, problems } = checkServerEnv(invalid);
  assert.equal(blocks, 2);
  assert.match(problems.join("\n"), /LAB_ENV_PROPERTY a\.mjs:/);
  assert.match(problems.join("\n"), /LAB_ENV_INHERITED a\.mjs:/);
  assert(!problems.join("\n").includes(marker));
  assert.throws(() => assertClean([...problems, marker], "LAB_SERVER_ENV"),
    (error) => error.message === "LAB_SERVER_ENV (3)" && !error.stack.includes(marker));
});

test("la inspección comprende variantes válidas y rechaza formas sin verificación", () => {
  const valid = folder({ "a.js": "Object['assign'](({ SSR:true, ['ASSETS_PREFIX']:void (0) }), ({}));" });
  assert.deepEqual(checkServerEnv(valid), { blocks: 1, problems: [] });
  const invalid = folder({ "b.js": "const env = { ASSETS_PREFIX: void 0, SSR: true };" });
  assert.match(checkServerEnv(invalid).problems.join("\n"), /LAB_ENV_SHAPE/);
});
