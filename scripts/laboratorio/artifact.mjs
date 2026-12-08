// Postproceso y controles del artefacto experimental (LAB-04.5).
// Todo lo de este módulo actúa solo sobre dist-laboratorio: el build de
// producción no lo importa.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { basename, join, relative } from "node:path";

/** Variables de entorno que el build experimental hereda; el resto se descarta. */
// Nombres cortos o comunes (CI, TZ, LANG, TERM…) se excluyen a propósito: basta
// con que aparezcan como subcadena en un módulo para que Astro los incruste
// (en GitHub Actions, `CI` acabó como `{ CI: "true" }` en el bundle).
const ENV_ALLOWLIST = /^(?:PATH|HOME|TMPDIR|TEMP|TMP|NODE_OPTIONS|SYSTEMROOT|COMSPEC|PATHEXT|WINDIR|APPDATA|LOCALAPPDATA|USERPROFILE|HTTPS?_PROXY|NO_PROXY|https?_proxy|no_proxy|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|VET24_LAB_CONFIG|WRANGLER_SEND_METRICS)$/;

/**
 * Astro inlinea en el bundle de servidor toda variable de process.env cuyo
 * nombre aparezca como subcadena de un módulo que use `import.meta.env` sin
 * punto (p. ej. la variable `_` que fija bash). Limitar el entorno evita que
 * valores de la máquina de build acaben en el artefacto y lo vuelvan no
 * determinista.
 */
export function buildEnv(env, extra = {}) {
  const out = {};
  for (const [key, value] of Object.entries(env)) if (ENV_ALLOWLIST.test(key)) out[key] = value;
  return { ...out, ...extra };
}

const TEXT = /\.(?:html|m?js|css|json|md|txt|xml|svg|webmanifest)$|^_headers$|^api-catalog$/i;

export function* textFiles(root) {
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && TEXT.test(entry.name)) {
      const path = join(entry.parentPath, entry.name);
      yield { path, rel: relative(root, path).split("\\").join("/"), body: readFileSync(path, "utf8") };
    }
  }
}

/** Patrones prohibidos en cualquier archivo de texto servido por el laboratorio. */
export const FORBIDDEN = [
  ["origen productivo", /https?:\/\/(?:www\.)?vet24cr\.com(?![a-z0-9.-])/i],
  ["Linkzip", /https?:\/\/(?:www\.)?linkzip\.uk\b/i],
  ["Turnstile", /challenges\.cloudflare\.com\/turnstile/i],
  ["Ezoic (scripts)", /ezojs\.com|ezoic\.net|ezstandalone|ezoic\.com\/(?!privacy\b)/i],
  ["Google Fonts", /fonts\.(?:googleapis|gstatic)\.com/i],
  ["jsDelivr", /cdn\.jsdelivr\.net/i],
  ["IndexNow", /indexnow/i],
  ["Google Analytics/Tag Manager", /googletagmanager\.com|google-analytics\.com/i],
];

export function scanClient(client) {
  const problems = [];
  for (const { rel, body } of textFiles(client)) {
    for (const [label, pattern] of FORBIDDEN) if (pattern.test(body)) problems.push(`${label}: ${rel}`);
  }
  return problems;
}

/**
 * Claves de verificación IndexNow: archivo .txt en la raíz cuyo contenido es
 * exactamente su propio nombre. Devuelve los nombres eliminados.
 */
export function removeIndexNowKeys(client) {
  const removed = [];
  for (const entry of readdirSync(client, { withFileTypes: true })) {
    if (!entry.isFile() || !/^[A-Za-z0-9-]{8,128}\.txt$/.test(entry.name)) continue;
    const path = join(client, entry.name);
    if (readFileSync(path, "utf8").trim() === basename(entry.name, ".txt")) {
      rmSync(path);
      removed.push(entry.name);
    }
  }
  return removed;
}

/** Hosts absolutos citados por el artefacto, con los archivos que los citan. */
export function externalHosts(client, ownHost = "laboratorio.vet24cr.com") {
  const hosts = new Map();
  for (const { rel, body } of textFiles(client)) {
    for (const match of body.matchAll(/\bhttps?:\/\/([a-z0-9.-]+\.[a-z]{2,})(?=[/:"'\s)\\<?#]|$)/gi)) {
      const host = match[1].toLowerCase();
      if (host === ownHost) continue;
      if (!hosts.has(host)) hosts.set(host, new Set());
      hosts.get(host).add(rel);
    }
  }
  return new Map([...hosts].sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * Hosts que el HTML/CSS cargaría sin intervención del usuario: atributos src,
 * srcset, poster, url() de CSS y <link> que no sean canonical/alternate.
 * El tráfico real se comprueba además con Playwright (tests/laboratorio).
 */
export function autoloadedHosts(client, ownHost = "laboratorio.vet24cr.com") {
  const hosts = new Map();
  const patterns = [
    /\b(?:src|srcset|poster|data-src)\s*=\s*["']\s*https?:\/\/([a-z0-9.-]+)/gi,
    /url\(\s*["']?https?:\/\/([a-z0-9.-]+)/gi,
    /<link\b(?![^>]*\brel=["']?(?:canonical|alternate)\b)[^>]*\bhref=["']https?:\/\/([a-z0-9.-]+)/gi,
  ];
  for (const { rel, body } of textFiles(client)) {
    if (!/\.(?:html|css)$/i.test(rel)) continue;
    for (const pattern of patterns) {
      for (const match of body.matchAll(pattern)) {
        const host = match[1].toLowerCase();
        if (host === ownHost) continue;
        if (!hosts.has(host)) hosts.set(host, new Set());
        hosts.get(host).add(rel);
      }
    }
  }
  return new Map([...hosts].sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * El objeto de entorno que Astro inyecta (`Object.assign({ "ASSETS_PREFIX": … }, {…})`)
 * solo puede llevar variables públicas conocidas y un segundo objeto vacío.
 */
export function checkServerEnv(server) {
  const allowed = new Set(["ASSETS_PREFIX", "BASE_URL", "DEV", "MODE", "PROD", "SITE", "SSR",
    "PUBLIC_VET24_LAB", "PUBLIC_VET24_LAB_SHA", "PUBLIC_VET24_LAB_DIRTY"]);
  const problems = [];
  let blocks = 0;
  for (const entry of readdirSync(server, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.m?js$/.test(entry.name)) continue;
    const body = readFileSync(join(entry.parentPath, entry.name), "utf8");
    for (const match of body.matchAll(/Object\.assign\(\{\s*("ASSETS_PREFIX"[\s\S]*?)\},\s*(\{[^{}]*\})\)/g)) {
      blocks++;
      for (const key of match[1].matchAll(/"([A-Za-z0-9_]+)":/g)) {
        if (!allowed.has(key[1])) problems.push(`variable pública inesperada ${key[1]} en ${entry.name}`);
      }
      if (match[2].replace(/\s/g, "") !== "{}") problems.push(`entorno de build filtrado en ${entry.name}: ${match[2]}`);
    }
  }
  return { blocks, problems };
}

/** Copia iconos y dependencias alojadas localmente al cliente experimental. */
export function installLabAssets(client, vendor = "vendor/laboratorio") {
  const icons = join(vendor, "iconos");
  for (const name of ["favicon-lab.svg", "favicon-lab.ico", "apple-touch-icon-lab.png"]) {
    copyFileSync(join(icons, name), join(client, name));
  }
  // Los iconos productivos también se sustituyen: los navegadores los piden
  // por convención aunque la página declare otros.
  copyFileSync(join(icons, "favicon-lab.svg"), join(client, "favicon.svg"));
  copyFileSync(join(icons, "favicon-lab.ico"), join(client, "favicon.ico"));

  const leafletSource = join(vendor, "leaflet-1.9.4");
  const leafletTarget = join(client, "vendor", "leaflet", "1.9.4");
  mkdirSync(join(leafletTarget, "images"), { recursive: true });
  for (const name of ["leaflet.js", "leaflet.css", "LICENSE"]) copyFileSync(join(leafletSource, name), join(leafletTarget, name));
  for (const name of readdirSync(join(leafletSource, "images"))) {
    copyFileSync(join(leafletSource, "images", name), join(leafletTarget, "images", name));
  }
}

export function assertClean(problems, what) {
  assert.equal(problems.length, 0, `${what}:\n  ${problems.join("\n  ")}`);
}
