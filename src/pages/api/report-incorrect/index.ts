import type { APIContext } from "astro";
import { env } from "cloudflare:workers";
import { hashIp, isAllowedReportOrigin, readBoundedJson, resolveIpSalt, singleLine } from "../../../lib/report-guard";
import { TURNSTILE_TEST_SECRET_KEY, verifyTurnstile } from "../../../lib/turnstile";

export const prerender = false;

const escapeHtml = (value = "") => String(value)
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;")
  .replace(/'/g, "&#039;");

const isEmail = (value = "") => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

const jsonResponse = (body: Record<string, unknown>, status = 200) => {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
};

let warnedFallbackSalt = false;

export async function POST({ request }: APIContext) {
  try {
    // Antes de leer el cuerpo: solo el mismo origen; sin Origin también es 403.
    if (!isAllowedReportOrigin(request.headers.get("Origin"), import.meta.env.DEV)) {
      return jsonResponse({ error: "FORBIDDEN_ORIGIN" }, 403);
    }
    // Cuerpo acotado antes de analizarlo: un cuerpo enorme no se lee entero.
    const read = await readBoundedJson(request);
    if (!read.ok) return jsonResponse({ error: read.status === 413 ? "PAYLOAD_TOO_LARGE" : "INVALID_REPORT" }, read.status);
    const parsed = read.value;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return jsonResponse({ error: "INVALID_REPORT" }, 422);
    const body = parsed as Record<string, unknown>;
    let invalidReport = false;
    const readText = (field: string, fallback: string, max: number) => {
      const value = body[field];
      if (value === undefined || value === null || value === "") return fallback;
      if (typeof value !== "string" || value.length > max) { invalidReport = true; return fallback; }
      return value.trim();
    };
    const clinic = readText("clinic", "Sin clínica indicada", 200);
    const reason = readText("reason", "Sin motivo indicado", 120);
    const description = readText("description", "Sin descripción", 5000);
    const contact = readText("contact", "", 320);
    if (invalidReport) return jsonResponse({ error: "INVALID_REPORT" }, 422);

    // Turnstile: después de validar el cuerpo y antes del límite por IP y del guardado.
    const configuredSecret = (env as { TURNSTILE_SECRET_KEY?: string }).TURNSTILE_SECRET_KEY;
    let turnstileSecret = typeof configuredSecret === "string" ? configuredSecret.trim() : "";
    if (!turnstileSecret && import.meta.env.DEV) turnstileSecret = TURNSTILE_TEST_SECRET_KEY;
    if (!turnstileSecret) {
      // Falla cerrado: sin secreto en producción no se acepta ningún reporte.
      console.error("TURNSTILE_SECRET_KEY no está configurado: se rechazan los reportes (falla cerrado).");
      return jsonResponse({ error: "CAPTCHA_UNAVAILABLE" }, 503);
    }
    const captcha = await verifyTurnstile({
      token: body.turnstileToken,
      secret: turnstileSecret,
      remoteIp: request.headers.get("CF-Connecting-IP"),
      allowDevHostnames: import.meta.env.DEV,
    });
    if (!captcha.ok) {
      if (captcha.reason === "unavailable") return jsonResponse({ error: "CAPTCHA_UNAVAILABLE" }, 503);
      return jsonResponse({ error: "CAPTCHA" }, 400);
    }

    const ip = request.headers.get("CF-Connecting-IP") || "127.0.0.1";
    const { salt, usingFallback } = resolveIpSalt((env as { REPORT_IP_SALT?: string }).REPORT_IP_SALT);
    if (usingFallback && !warnedFallbackSalt) {
      warnedFallbackSalt = true;
      console.warn("REPORT_IP_SALT no está configurado: se usa la sal de reserva pública. Crear el secreto en Cloudflare.");
    }
    const ipHash = await hashIp(ip, salt);

    const db = (env as { DB?: D1Database }).DB;
    if (!db) return jsonResponse({ error: "LIVE_UNAVAILABLE" }, 503);
    try {
        const rateCheck = await db.prepare(
          "SELECT COUNT(*) as count FROM reports WHERE ip_hash = ? AND created_at > datetime('now', '-15 minutes')"
        ).bind(ipHash).first<{ count: number }>();

        if (rateCheck && rateCheck.count >= 3) {
          return jsonResponse({
            error: "Has enviado demasiados reportes. Por favor, inténtalo de nuevo en 15 minutos.",
          }, 429);
        }

        await db.prepare(
          "INSERT INTO reports (clinic_slug, clinic_name, reason, description, contact, ip_hash) VALUES (?, ?, ?, ?, ?, ?)"
        ).bind(
          clinic,
          clinic,
          reason,
          description,
          contact,
          ipHash
        ).run();
    } catch (dbErr: unknown) {
      console.error("Error al guardar el reporte en Cloudflare D1:", dbErr instanceof Error ? dbErr.message : String(dbErr));
      return jsonResponse({ error: "LIVE_UNAVAILABLE" }, 503);
    }

    const emailBinding = (env as any)?.EMAIL;
    const toEmail = (env as any)?.REPORTS_TO_EMAIL || (env as any)?.TO_EMAIL || "g1721m@gmail.com";
    const fromEmail = (env as any)?.REPORTS_FROM_EMAIL || "reportes@vet24cr.com";

    if (!emailBinding?.send) {
      // Sin volcar el cuerpo: contiene el contacto de la persona y el token de Turnstile.
      console.warn("Cloudflare Email binding EMAIL is not configured: the report was saved but not emailed.");
      return jsonResponse({ success: true, db_saved: true, email_sent: false });
    }

    let sendResult: { messageId?: string } | null = null;
    try {
      sendResult = await emailBinding.send({
        to: toEmail,
        from: {
          email: fromEmail,
          name: "Vet24 Reportes",
        },
        ...(isEmail(contact) ? { replyTo: contact } : {}),
        subject: `[Vet24] Inconsistencia: ${singleLine(clinic)}`,
        text: [
          "Alerta de inconsistencia en clínica",
          "",
          `Clínica: ${clinic}`,
          `Motivo: ${reason}`,
          `Descripción: ${description}`,
          `Contacto: ${contact || "No proporcionado"}`,
        ].join("\n"),
        html: `
        <div style="font-family: Arial, sans-serif; padding: 20px; color: #25312b;">
          <h2 style="color: #e71d54; border-bottom: 2px solid #f4b6c8; padding-bottom: 10px;">Alerta de inconsistencia en clínica</h2>
          <p style="font-size: 16px;">Un usuario reportó datos posiblemente incorrectos en Vet24.</p>
          <table style="width: 100%; border-collapse: collapse; margin-top: 15px;">
            <tr style="background: #fff5f8;">
              <td style="padding: 10px; border: 1px solid #ead7dd; font-weight: bold; width: 120px;">Clínica:</td>
              <td style="padding: 10px; border: 1px solid #ead7dd;">${escapeHtml(clinic)}</td>
            </tr>
            <tr>
              <td style="padding: 10px; border: 1px solid #ead7dd; font-weight: bold;">Motivo:</td>
              <td style="padding: 10px; border: 1px solid #ead7dd;">${escapeHtml(reason)}</td>
            </tr>
            <tr style="background: #fff5f8;">
              <td style="padding: 10px; border: 1px solid #ead7dd; font-weight: bold;">Descripción:</td>
              <td style="padding: 10px; border: 1px solid #ead7dd; white-space: pre-wrap;">${escapeHtml(description)}</td>
            </tr>
            <tr>
              <td style="padding: 10px; border: 1px solid #ead7dd; font-weight: bold;">Contacto:</td>
              <td style="padding: 10px; border: 1px solid #ead7dd;">${contact ? escapeHtml(contact) : "<em>No proporcionado</em>"}</td>
            </tr>
          </table>
        </div>
        `,
      });
    } catch (emailError: unknown) {
      console.error("Reporte guardado, pero falló el correo:", emailError instanceof Error ? emailError.message : String(emailError));
      return jsonResponse({ success: true, db_saved: true, email_sent: false });
    }

    return jsonResponse({
      success: true,
      db_saved: !!db,
      email_sent: true,
      email_id: sendResult?.messageId || null,
    });
  } catch (err: any) {
    // El detalle solo va al registro del servidor; el cliente recibe un código fijo.
    console.error("Error sending report:", err?.code || "", err?.message);
    return jsonResponse({ error: "INTERNAL_ERROR" }, 500);
  }
}
