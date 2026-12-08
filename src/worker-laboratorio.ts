import { isPrerender } from "virtual:astro-cloudflare:config";
import officialHandler from "@astrojs/cloudflare/entrypoints/server";
import { handleAgentRequest } from "./lib/agent-http";
import { applySecurityHeaders } from "./lib/security-headers";
import { createLabAccess, labRequestAllowed } from "./lib/lab-access";
import { handleStatusOverride } from "./pages/api/status-override";
import { labBuild, labRefusal } from "./laboratorio/respuestas";

type LabEnv = Env & { LAB_MODE?: string; LAB_ACCESS_ISSUER?: string; LAB_ACCESS_AUD?: string };
const disabled = /^\/(?:admin|sitemap[^/]*|ads\.txt)(?:\/|$)/i;
const publicApi = new Set([
  "/api/catalog.json", "/api/openapi.json", "/api/readme.md",
  "/api/clinics-links-manifest.json", "/api/status-override",
]);
const prerenderPaths = new Set(["/__astro_prerender", "/__astro_static_paths"]);
let verifier: ReturnType<typeof createLabAccess> | undefined;

// `authenticated` distingue la respuesta vacía para visitantes sin sesión de
// las respuestas informativas, que solo ve quien ya superó Access.
async function dispatch(request: Request, env: LabEnv, context: ExecutionContext): Promise<Response & { authenticated?: boolean }> {
  const url = new URL(request.url);
  // Astro's internal server uses the same entrypoint to build public assets.
  if (isPrerender && request.method === "POST" && prerenderPaths.has(url.pathname)) {
    return officialHandler.fetch(request, env, context);
  }
  if (env.LAB_MODE === "access" && verifier === undefined) {
    verifier = createLabAccess(env.LAB_ACCESS_ISSUER ?? "", env.LAB_ACCESS_AUD ?? "");
  }
  if (!await labRequestAllowed(request, env.LAB_MODE, verifier)) return new Response(null, { status: 403 });
  return Object.assign(await authorized(request, env, context, url), { authenticated: true });
}

async function authorized(request: Request, env: LabEnv, context: ExecutionContext, url: URL) {
  if (!["GET", "HEAD"].includes(request.method)) return labRefusal("method", request, url.pathname);
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname).replace(/\/{2,}/g, "/").replace(/\/$/, "");
  } catch {
    return labRefusal("encoding", request, url.pathname);
  }

  if (disabled.test(pathname)) return labRefusal("disabled", request, pathname);
  if (pathname.toLowerCase().startsWith("/api/") && !publicApi.has(pathname)) return labRefusal("api", request, pathname);
  if (pathname === "/api/status-override") return handleStatusOverride(request, env);

  return handleAgentRequest(request, env, context, (req, bindings, ctx) =>
    officialHandler.fetch(req, bindings, ctx));
}

export default {
  async fetch(request: Request, env: LabEnv, context: ExecutionContext) {
    const result = await dispatch(request, env, context);
    const response = applySecurityHeaders(result);
    const headers = new Headers(response.headers);
    if (result.authenticated) headers.set("X-Vet24-Lab-Build", labBuild());
    headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    headers.set("Cache-Control", "private, no-store");
    return new Response(request.method === "HEAD" ? null : response.body, {
      status: response.status, statusText: response.statusText, headers,
    });
  },
};
