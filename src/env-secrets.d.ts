// Secretos que NO están en wrangler.toml (worker-configuration.d.ts es generado
// y solo conoce las variables declaradas allí). Se crean en Cloudflare, nunca en el repo.
declare namespace Cloudflare {
  interface Env {
    /** Sal del hash de IP de /api/report-incorrect. Opcional: sin ella se usa una sal de reserva pública. */
    REPORT_IP_SALT?: string;
    /** Clave secreta de Turnstile (/api/report-incorrect). Sin ella, en producción el endpoint falla cerrado (503). */
    TURNSTILE_SECRET_KEY?: string;
  }
}
