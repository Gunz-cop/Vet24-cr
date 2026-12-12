import { defineMiddleware } from "astro:middleware";
import { AGENT_LINK_HEADER, isAgentDiscoverableHtmlPath } from "./lib/agent-discovery";
import { env as workerEnv } from "cloudflare:workers";
import { guardAdmin, isAdminPath, protectResponse, type AdminIdentity } from "./lib/admin/auth";

import { IS_LAB } from "./lib/lab-flag.ts";
import { SITE_ORIGIN } from "./lib/seo.ts";

const CANONICAL_HOST = new URL(SITE_ORIGIN).hostname;

function canonicalRedirect(url: URL): Response | undefined {
  const isCanonicalHost = url.hostname === CANONICAL_HOST;
  const isHttps = url.protocol === "https:";
  const hasIndex = url.pathname.endsWith("/index.html");
  const isApiCatalog = url.pathname === "/.well-known/api-catalog";
  const needsSlash =
    !url.pathname.endsWith("/") &&
    !url.pathname.includes(".") &&
    url.pathname !== "" &&
    !isApiCatalog;

  if (!isCanonicalHost || !isHttps || hasIndex || needsSlash) {
    url.protocol = "https:";
    url.hostname = CANONICAL_HOST;

    if (hasIndex) {
      url.pathname = url.pathname.slice(0, -"index.html".length);
    }

    if (needsSlash && !url.pathname.endsWith("/")) {
      url.pathname = `${url.pathname}/`;
    }

    return Response.redirect(url, IS_LAB ? 302 : 301);
  }
}

export const onRequest = defineMiddleware(async (context, next) => {
  const url = new URL(context.request.url);
  if (isAdminPath(url.pathname)) {
    const props = (context.locals.cfContext as { props?: { adminIdentity?: AdminIdentity } } | undefined)?.props;
    const auth = await guardAdmin(context.request, workerEnv, props?.adminIdentity);
    if (auth.response) return auth.response;
    if (IS_LAB && !url.pathname.startsWith("/api/") && ["GET", "HEAD"].includes(context.request.method)) {
      const redirect = canonicalRedirect(url);
      if (redirect) return protectResponse(context.request, redirect);
    }
    return protectResponse(context.request, await next());
  }
  // Endpoints decide their method/status; canonicalization must never turn a
  // mutation into a redirected GET, including retired compatibility routes.
  if (url.pathname.startsWith('/api/')) return next();
  const isLocalHost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (isLocalHost) {
    const response = await next();
    if (!isAgentDiscoverableHtmlPath(url.pathname)) return response;
    const headers = new Headers(response.headers);
    headers.set("Link", AGENT_LINK_HEADER);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }

  const redirect = canonicalRedirect(url);
  if (redirect) return redirect;

  const response = await next();
  if (isAgentDiscoverableHtmlPath(url.pathname)) {
    const headers = new Headers(response.headers);
    headers.set("Link", AGENT_LINK_HEADER);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
  return response;
});
