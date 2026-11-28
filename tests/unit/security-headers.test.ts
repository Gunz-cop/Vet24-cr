import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SECURITY_HEADERS, applySecurityHeaders } from "../../src/lib/security-headers.ts";

const EXPECTED = {
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "geolocation=(self), microphone=(), camera=()",
};

test("lista compartida: exactamente las cinco cabeceras acordadas", () => {
  assert.deepEqual({ ...SECURITY_HEADERS }, EXPECTED);
});

test("HSTS sin includeSubDomains ni preload; sin CSP todavía", () => {
  assert.doesNotMatch(SECURITY_HEADERS["Strict-Transport-Security"], /includeSubDomains|preload/i);
  assert.equal("Content-Security-Policy" in SECURITY_HEADERS, false);
});

test("applySecurityHeaders añade la lista y conserva Link, CORS y Cache-Control", () => {
  const original = new Response("hola", {
    status: 201,
    headers: {
      Link: "</llms.txt>; rel=\"describedby\"",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "private, no-store",
    },
  });
  const out = applySecurityHeaders(original);
  assert.equal(out.status, 201);
  for (const [k, v] of Object.entries(EXPECTED)) assert.equal(out.headers.get(k), v, k);
  assert.equal(out.headers.get("Link"), "</llms.txt>; rel=\"describedby\"");
  assert.equal(out.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(out.headers.get("Cache-Control"), "private, no-store");
});

test("applySecurityHeaders funciona con respuestas de cabeceras inmutables (redirect)", async () => {
  const out = applySecurityHeaders(Response.redirect("https://vet24cr.com/", 301));
  assert.equal(out.status, 301);
  assert.equal(out.headers.get("Location"), "https://vet24cr.com/");
  assert.equal(out.headers.get("X-Content-Type-Options"), "nosniff");
});

test("applySecurityHeaders sobrescribe un valor más débil ya presente", () => {
  const out = applySecurityHeaders(new Response("x", { headers: { "X-Frame-Options": "ALLOWALL" } }));
  assert.equal(out.headers.get("X-Frame-Options"), "SAMEORIGIN");
});

function globalBlock(file: string): Record<string, string> {
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === "/*");
  assert.notEqual(start, -1, "public/_headers debe tener un bloque /*");
  const block: Record<string, string> = {};
  for (const line of lines.slice(start + 1)) {
    if (!/^\s+\S/.test(line)) break;
    const i = line.indexOf(":");
    block[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return block;
}

test("public/_headers (assets estáticos) lleva la MISMA lista que el Worker", () => {
  const block = globalBlock("public/_headers");
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(block[k], v, `_headers: ${k}`);
  assert.equal("Content-Security-Policy" in block, false);
  assert.equal(block["Access-Control-Allow-Methods"], "GET, HEAD", "no romper CORS existente");
});

test("public/_headers conserva el Link de descubrimiento", () => {
  const text = readFileSync("public/_headers", "utf8");
  assert.match(text, /^\/clinica\/\*\n\s+Link: /m);
});

test("el Worker aplica applySecurityHeaders a todas las respuestas", () => {
  const src = readFileSync("src/worker.ts", "utf8");
  assert.match(src, /import \{ applySecurityHeaders \} from "\.\/lib\/security-headers\.ts"/);
  assert.match(src, /return applySecurityHeaders\(await dispatch\(request, env, context\)\)/);
});
