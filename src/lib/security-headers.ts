/**
 * Cabeceras de seguridad del sitio. Fuente única para las respuestas dinámicas
 * (Worker, `src/worker.ts`).
 *
 * ⚠ HAY QUE TOCAR DOS SITIOS: `public/_headers` NO se aplica a las respuestas
 * que genera el Worker (rutas de `run_worker_first` y endpoints), y esta lista
 * no se aplica a los assets estáticos que sirve Cloudflare directamente. La
 * lista de `public/_headers` (bloque `/*`) debe ser idéntica a esta;
 * `tests/unit/security-headers.test.ts` falla si divergen.
 *
 * CSP: pendiente a propósito. Hay scripts en línea (Astro) y posiblemente
 * terceros (Ezoic); una CSP que bloquee rompería el sitio. Ver
 * `docs/seguridad-aplicada.md` §7.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  // Sin includeSubDomains ni preload, a propósito (decisión del dueño).
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  // geolocation=(self) y no (): el sitio usa navigator.geolocation (orden por
  // cercanía y SOS); con geolocation=() el navegador lo bloquea y 7 pruebas e2e fallan.
  "Permissions-Policy": "geolocation=(self), microphone=(), camera=()",
});

/**
 * Devuelve la respuesta con las cabeceras de seguridad. Copia la respuesta
 * porque las de `fetch`/`Response.redirect` tienen cabeceras inmutables.
 * Conserva el resto de cabeceras (`Link`, CORS, `Cache-Control`, ...).
 */
export function applySecurityHeaders(response: Response): Response {
  // Las respuestas WebSocket (101) no admiten copia con cuerpo/cabeceras nuevas.
  if (response.status === 101) return response;
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
