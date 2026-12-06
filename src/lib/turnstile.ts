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
/** Tiempo máximo de la llamada a `siteverify`; al agotarse falla cerrado (`unavailable`). */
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

  let response: Response;
  try {
    response = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: "POST",
      body: form,
      // siteverify never redirects: a 3xx must fail closed instead of re-sending the secret elsewhere.
      redirect: "manual",
      signal: AbortSignal.timeout(TURNSTILE_VERIFY_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (!response.ok) return { ok: false, reason: "unavailable" };

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (!data || typeof data !== "object") return { ok: false, reason: "unavailable" };

  const result = data as { success?: unknown; hostname?: unknown };
  if (result.success !== true) return { ok: false, reason: "rejected" };

  // El hostname es obligatorio: ausente, no cadena o distinto → rejected (falla cerrado).
  const host = result.hostname;
  if (typeof host !== "string") return { ok: false, reason: "rejected" };
  const hostOk = host === ALLOWED_HOSTNAME || (allowDevHostnames && (host === "localhost" || host === "example.com"));
  if (!hostOk) return { ok: false, reason: "rejected" };
  return { ok: true };
}
