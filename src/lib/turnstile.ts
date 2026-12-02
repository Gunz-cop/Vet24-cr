/**
 * Verificación de Cloudflare Turnstile para `POST /api/report-incorrect`.
 * Módulo puro (sin `cloudflare:workers`): el `fetch` es inyectable para las pruebas.
 * Falla cerrado: ante cualquier duda el reporte no se acepta.
 */

/** Clave PÚBLICA del sitio (no es secreta). Widget «managed» de vet24cr.com. */
export const TURNSTILE_SITE_KEY = "0x4AAAAAAGY6BYsR5oe2nf5P";
/** Clave pública de PRUEBA de Cloudflare (siempre pasa). Solo en desarrollo. */
export const TURNSTILE_TEST_SITE_KEY = "1x00000000000000000000AA";
/** Clave secreta de PRUEBA de Cloudflare (siempre pasa). Solo en desarrollo. */
export const TURNSTILE_TEST_SECRET_KEY = "1x0000000000000000000000000000000AA";

export const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

const ALLOWED_HOSTNAME = "vet24cr.com";
/** Tiempo máximo de la llamada a siteverify, incluida lectura de respuesta. */
export const TURNSTILE_VERIFY_TIMEOUT_MS = 5000;

export type TurnstileResult =
  | { ok: true }
  | { ok: false; reason: "missing-token" | "rejected" | "unavailable" };

export interface VerifyTurnstileOptions {
  token: unknown;
  secret: string;
  remoteIp?: string | null;
  fetchImpl?: typeof fetch;
  /**
   * Solo desarrollo: admite `localhost` y `example.com` (el hostname que devuelven
   * las claves de prueba de Cloudflare). En producción ambos se rechazan, así que
   * ni siquiera el secreto de prueba abre el endpoint.
   */
  allowDevHostnames?: boolean;
}

export async function verifyTurnstile(options: VerifyTurnstileOptions): Promise<TurnstileResult> {
  const { token, secret, remoteIp, fetchImpl = fetch, allowDevHostnames = false } = options;
  if (typeof token !== "string" || token.trim() === "") return { ok: false, reason: "missing-token" };

  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  if (remoteIp) form.append("remoteip", remoteIp);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TURNSTILE_VERIFY_TIMEOUT_MS);
  let data: unknown;
  try {
    const response = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: "POST", body: form, signal: controller.signal, redirect: "manual"
    });
    if (!response.ok || controller.signal.aborted) return { ok: false, reason: "unavailable" };
    data = await response.json();
    if (controller.signal.aborted) return { ok: false, reason: "unavailable" };
  } catch {
    return { ok: false, reason: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
  if (!data || typeof data !== "object") return { ok: false, reason: "unavailable" };

  const result = data as { success?: unknown; hostname?: unknown };
  if (result.success !== true) return { ok: false, reason: "rejected" };

  const host = result.hostname;
  const hostOk = typeof host === "string" && (host === ALLOWED_HOSTNAME || (allowDevHostnames && (host === "localhost" || host === "example.com")));
  if (!hostOk) return { ok: false, reason: "rejected" };
  return { ok: true };
}
