import { IS_LAB } from "./lab-flag.ts";

export const SITE_ORIGIN = IS_LAB ? "https://laboratorio.vet24cr.com" : "https://vet24cr.com";

const CANONICAL_HOST = new URL(SITE_ORIGIN).hostname;

export function canonicalRedirect(url: URL): Response | undefined {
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

export function normalizeSlug(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function canonicalUrl(pathname = "/"): string {
  let path = pathname.split("?")[0].split("#")[0] || "/";

  if (path.endsWith("/index.html")) {
    path = path.slice(0, -"index.html".length);
  }

  if (!path.startsWith("/")) {
    path = `/${path}`;
  }

  if (!path.endsWith("/")) {
    path = `${path}/`;
  }

  return `${SITE_ORIGIN}${path}`;
}

export function absoluteUrl(pathname = "/"): string {
  return canonicalUrl(pathname);
}

