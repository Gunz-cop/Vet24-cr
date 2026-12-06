/**
 * Protecciones de `POST /api/report-incorrect`: comprobación de `Origin` y
 * hash de IP con sal.
 */

export const REPORT_ALLOWED_ORIGIN = "https://vet24cr.com";

/**
 * Solo se acepta el mismo origen. Decisión: una petición SIN `Origin` también
 * se rechaza (403). Los navegadores siempre envían `Origin` en un POST con
 * `fetch` desde el propio sitio, así que el formulario legítimo no se ve
 * afectado; los clientes sin `Origin` (curl, scripts) quedan fuera a propósito.
 * No es una defensa completa (un script puede falsificar la cabecera): frena
 * el abuso desde otros sitios web; Turnstile sigue pendiente.
 * `http://localhost[:puerto]` solo se admite en desarrollo (`allowLocalhost`).
 */
export function isAllowedReportOrigin(origin: string | null, allowLocalhost = false): boolean {
  if (!origin) return false;
  if (origin === REPORT_ALLOWED_ORIGIN) return true;
  return allowLocalhost && /^http:\/\/localhost(:\d{1,5})?$/.test(origin);
}

/**
 * Sal de reserva, PÚBLICA (está en el repo): solo evita que el endpoint se
 * rompa si falta el secreto. No protege contra fuerza bruta. El dueño debe
 * crear el secreto `REPORT_IP_SALT` en Cloudflare (ver docs/seguridad-aplicada.md).
 */
export const FALLBACK_IP_SALT = "vet24-report-ip-fallback-v1-public";

export function resolveIpSalt(configured: unknown): { salt: string; usingFallback: boolean } {
  if (typeof configured === "string" && configured.trim() !== "") {
    return { salt: configured, usingFallback: false };
  }
  return { salt: FALLBACK_IP_SALT, usingFallback: true };
}

/** HMAC-SHA-256(sal, ip) en hexadecimal. Con otra sal, el mismo IP da otro hash. */
export async function hashIp(ip: string, salt: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(ip));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Largest legitimate report is about 7 KB (description 5000 + fields + Turnstile token). */
export const REPORT_MAX_BODY_BYTES = 20_000;

/** Free text bound for a single-line header or subject: control characters
 * (including CR/LF) become spaces so user input can never add lines. */
export function singleLine(value: string, max = 200): string {
  return value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** Reads the request body as JSON with a hard size bound, before any other work. */
export async function readBoundedJson(request: Request, max = REPORT_MAX_BODY_BYTES): Promise<{ ok: true; value: unknown } | { ok: false; status: 413 | 422 }> {
  const declared = request.headers.get("Content-Length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > max)) return { ok: false, status: 413 };
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel(); return { ok: false, status: 413 }; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return { ok: true, value: JSON.parse(new TextDecoder().decode(bytes)) }; } catch { return { ok: false, status: 422 }; }
}
