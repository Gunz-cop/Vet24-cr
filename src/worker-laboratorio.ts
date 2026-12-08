import { isPrerender } from "virtual:astro-cloudflare:config";
import officialHandler from "@astrojs/cloudflare/entrypoints/server";
import { handleAgentRequest } from "./lib/agent-http";
import { applySecurityHeaders } from "./lib/security-headers";
import { createLabAccess, labRequestAllowed } from "./lib/lab-access";
import { handleStatusOverride } from "./pages/api/status-override";

type LabEnv = Env & { LAB_MODE?: string; LAB_ACCESS_ISSUER?: string; LAB_ACCESS_AUD?: string };
const disabled = /^\/(?:admin|sitemap[^/]*|ads\.txt)(?:\/|$)/i;
const publicApi = new Set([
  "/api/catalog.json", "/api/openapi.json", "/api/readme.md",
  "/api/clinics-links-manifest.json", "/api/status-override",
]);
const prerenderPaths = new Set(["/__astro_prerender", "/__astro_static_paths"]);
let verifier: ReturnType<typeof createLabAccess> | undefined;

async function dispatch(request: Request, env: LabEnv, context: ExecutionContext) {
  const url = new URL(request.url);
  // Astro's internal server uses the same entrypoint to build public assets.
  if (isPrerender && request.method === "POST" && prerenderPaths.has(url.pathname)) {
    return officialHandler.fetch(request, env, context);
  }
  if (env.LAB_MODE === "access" && verifier === undefined) {
    verifier = createLabAccess(env.LAB_ACCESS_ISSUER ?? "", env.LAB_ACCESS_AUD ?? "");
  }
  if (!await labRequestAllowed(request, env.LAB_MODE, verifier)) return new Response(null, { status: 403 });

  if (!["GET", "HEAD"].includes(request.method)) {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname).replace(/\/{2,}/g, "/").replace(/\/$/, "");
  } catch {
    return new Response(null, { status: 400 });
  }

  if (disabled.test(pathname) || (pathname.toLowerCase().startsWith("/api/") && !publicApi.has(pathname))) {
    return new Response(null, { status: 404 });
  }
  if (pathname === "/api/status-override") return handleStatusOverride(request, env);

  return handleAgentRequest(request, env, context, (req, bindings, ctx) =>
    officialHandler.fetch(req, bindings, ctx));
}

export default {
  async fetch(request: Request, env: LabEnv, context: ExecutionContext) {
    const response = applySecurityHeaders(await dispatch(request, env, context));
    const headers = new Headers(response.headers);
    headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    headers.set("Cache-Control", "private, no-store");
    return new Response(request.method === "HEAD" ? null : response.body, {
      status: response.status, statusText: response.statusText, headers,
    });
  },
};
