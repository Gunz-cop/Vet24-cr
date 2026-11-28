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
