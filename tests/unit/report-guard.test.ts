import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { FALLBACK_IP_SALT, hashIp, isAllowedReportOrigin, resolveIpSalt } from "../../src/lib/report-guard.ts";

test("Origin: el mismo origen pasa", () => {
  assert.equal(isAllowedReportOrigin("https://vet24cr.com"), true);
});

test("Origin: otro origen → rechazado", () => {
  for (const o of [
    "https://evil.example",
    "https://www.vet24cr.com",
    "http://vet24cr.com",
    "https://vet24cr.com.evil.example",
    "https://vet24cr.com:8443",
    "https://vet24cr.com/",
    "null",
  ]) assert.equal(isAllowedReportOrigin(o), false, o);
});

test("Origin: ausente → rechazado (curl y similares)", () => {
  assert.equal(isAllowedReportOrigin(null), false);
  assert.equal(isAllowedReportOrigin(""), false);
  assert.equal(isAllowedReportOrigin(null, true), false);
});

test("Origin: localhost solo en desarrollo", () => {
  assert.equal(isAllowedReportOrigin("http://localhost:4321", true), true);
  assert.equal(isAllowedReportOrigin("http://localhost", true), true);
  assert.equal(isAllowedReportOrigin("http://localhost:4321", false), false);
  assert.equal(isAllowedReportOrigin("http://localhost:4321"), false);
  assert.equal(isAllowedReportOrigin("http://localhost.evil.example", true), false);
  assert.equal(isAllowedReportOrigin("https://localhost:4321", true), false);
});

test("sal: se usa la configurada; sin ella, la de reserva", () => {
  assert.deepEqual(resolveIpSalt("secreto"), { salt: "secreto", usingFallback: false });
  for (const v of [undefined, null, "", "   ", 42])
    assert.deepEqual(resolveIpSalt(v), { salt: FALLBACK_IP_SALT, usingFallback: true }, String(v));
});

test("hash de IP: determinista, depende de la sal y no es SHA-256 plano", async () => {
  const a = await hashIp("203.0.113.7", "sal-a");
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(await hashIp("203.0.113.7", "sal-a"), a);
  assert.notEqual(await hashIp("203.0.113.7", "sal-b"), a);
  assert.notEqual(await hashIp("203.0.113.8", "sal-a"), a);
  const plain = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("203.0.113.7"))).toString("hex");
  assert.notEqual(a, plain);
  assert.notEqual(await hashIp("203.0.113.7", FALLBACK_IP_SALT), plain);
});

test("endpoint: comprueba Origin antes de leer el cuerpo y usa la sal; mantiene los límites", () => {
  const src = readFileSync("src/pages/api/report-incorrect/index.ts", "utf8");
  const guard = src.indexOf("isAllowedReportOrigin(");
  assert.ok(guard > 0 && guard < src.indexOf("request.json()"), "Origin antes del cuerpo");
  assert.match(src, /FORBIDDEN_ORIGIN"[^)]*403/);
  assert.match(src, /REPORT_IP_SALT/);
  assert.match(src, /rateCheck\.count >= 3/);
  assert.match(src, /-15 minutes/);
  assert.match(src, /description", "Sin descripción", 5000/);
});

test("el repo no contiene ninguna sal real: solo la de reserva pública", () => {
  assert.match(FALLBACK_IP_SALT, /fallback/);
  const wrangler = readFileSync("wrangler.toml", "utf8");
  assert.doesNotMatch(wrangler, /REPORT_IP_SALT\s*=/);
});
