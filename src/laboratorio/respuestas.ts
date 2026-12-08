// Respuestas informativas del Worker experimental (LAB-04.5).
// Solo se emiten tras superar Cloudflare Access: a un visitante sin sesión el
// Worker sigue respondiendo 403 sin cuerpo. Conservan el código HTTP original
// y no cargan recursos externos.

export type LabRefusal = "disabled" | "api" | "method" | "encoding";

const BUILD = String(import.meta.env.PUBLIC_VET24_LAB_SHA ?? "desconocido")
  + (import.meta.env.PUBLIC_VET24_LAB_DIRTY ? "-dirty" : "");

const COPY: Record<LabRefusal, { status: number; title: string; body: string }> = {
  disabled: {
    status: 404,
    title: "Ruta deshabilitada en el laboratorio",
    body: "El panel de administración, los sitemaps y ads.txt existen solo en producción. "
      + "En el entorno experimental están desactivados a propósito.",
  },
  api: {
    status: 404,
    title: "Endpoint no disponible en el laboratorio",
    body: "El laboratorio expone únicamente la API pública de lectura (catálogo, OpenAPI, guía y estados). "
      + "Los reportes, el panel y cualquier escritura están desactivados.",
  },
  method: {
    status: 405,
    title: "El laboratorio es de solo lectura",
    body: "Solo se aceptan peticiones GET y HEAD. Formularios, reportes y escrituras están desactivados "
      + "en el entorno experimental.",
  },
  encoding: {
    status: 400,
    title: "Dirección no válida",
    body: "La ruta solicitada contiene una codificación que no se puede interpretar.",
  },
};

const escape = (value: string) => value.replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

export function labBuild(): string {
  return BUILD;
}

function wantsJson(request: Request, pathname: string): boolean {
  if (pathname.toLowerCase().startsWith("/api/")) return true;
  const accept = request.headers.get("Accept") ?? "";
  return /\bapplication\/(?:[\w.+-]+\+)?json\b/i.test(accept) && !/\btext\/html\b/i.test(accept);
}

function html(kind: LabRefusal): string {
  const { status, title, body } = COPY[kind];
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="theme-color" content="#facc15">
<link rel="icon" href="/favicon-lab.svg" type="image/svg+xml">
<title>[LAB] ${escape(title)} | Vet24 Costa Rica</title>
<style>
:root{color-scheme:light dark;--bg:#f8fafc;--fg:#0f172a;--muted:#334155;--card:#fff;--line:#cbd5e1;--link:#1d4ed8}
@media (prefers-color-scheme:dark){:root{--bg:#0b1220;--fg:#f1f5f9;--muted:#cbd5e1;--card:#111a2e;--line:#334155;--link:#93c5fd}}
*{box-sizing:border-box}body{margin:0;font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--fg)}
.strip{display:flex;flex-wrap:wrap;justify-content:center;gap:.25rem .75rem;padding:.35rem 1rem;background:#facc15;color:#111827;border-bottom:1px solid #a16207;font-size:.75rem;font-weight:800;letter-spacing:.06em}
.strip code{font:600 .75rem ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:0}
main{max-width:40rem;margin:3rem auto;padding:0 1.25rem}
.card{background:var(--card);border:1px solid var(--line);border-radius:1rem;padding:1.5rem}
.code{font-weight:700;color:var(--muted);margin:0 0 .25rem}
h1{font-size:1.5rem;line-height:1.25;margin:0 0 .75rem}p{margin:0 0 1rem;color:var(--muted)}
a{color:var(--link);font-weight:600}a:focus-visible{outline:3px solid #facc15;outline-offset:2px}
</style>
</head>
<body>
<div class="strip" role="note" aria-label="Aviso de entorno"><span>LABORATORIO · ENTORNO EXPERIMENTAL</span><span>build <code>${escape(BUILD.slice(0, 12))}</code></span></div>
<main><div class="card">
<p class="code">Error ${status}</p>
<h1>${escape(title)}</h1>
<p>${escape(body)}</p>
<p><a href="/">Volver al inicio del laboratorio</a></p>
</div></main>
</body>
</html>
`;
}

/** Respuesta informativa para una petición ya autenticada. */
export function labRefusal(kind: LabRefusal, request: Request, pathname: string): Response {
  const { status, title, body } = COPY[kind];
  const headers = new Headers();
  if (kind === "method") headers.set("Allow", "GET, HEAD");
  if (wantsJson(request, pathname)) {
    headers.set("Content-Type", "application/json; charset=utf-8");
    return new Response(JSON.stringify({ status, error: title, detalle: body, entorno: "laboratorio" }) + "\n",
      { status, headers });
  }
  headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response(html(kind), { status, headers });
}
