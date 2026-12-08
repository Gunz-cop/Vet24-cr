import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const noIndex = "noindex, nofollow, noarchive";
const commit = execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
// Hosts externos que el laboratorio puede pedir: solo teselas de OpenStreetMap
// (el mapa). Las peticiones se abortan igualmente: la prueba no genera tráfico real.
const allowedExternal = /^(?:[abc]\.)?tile\.openstreetmap\.org$/;

async function recordExternal(page: Page, baseURL: string | undefined) {
  const outside: string[] = [];
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === baseURL || url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    outside.push(url.hostname);
    return route.abort();
  });
  return outside;
}

async function expectStrip(page: Page) {
  const strip = page.getByRole("note", { name: "Aviso de entorno" });
  await expect(strip).toHaveCount(1);
  await expect(strip).toBeInViewport();
  await expect(strip).toContainText("LABORATORIO · ENTORNO EXPERIMENTAL");
  await expect(strip).toHaveAttribute("data-lab-build", new RegExp("^" + commit + "(?:-dirty)?$"));
  await expect(page).toHaveTitle(/^\[LAB\] /);
  return strip;
}

test("directorio, filtro y ficha pública en el dispositivo", async ({ page, baseURL }) => {
  const outside = await recordExternal(page, baseURL);
  const response = await page.goto("/");
  expect(response?.headers()["x-robots-tag"]).toBe(noIndex);
  expect(response?.headers()["x-vet24-lab-build"]).toMatch(new RegExp("^" + commit));
  const strip = await expectStrip(page);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", noIndex);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://laboratorio.vet24cr.com/");
  await expect(page.getByRole("complementary", { name: "Entorno experimental" })).toHaveCount(0);

  const input = page.getByRole("searchbox");
  await input.fill("no existe vet24 fixture");
  await expect(page.getByText(/no encontramos veterinarias/i).first()).toBeVisible();
  await input.fill("hems");
  const clinic = page.locator('a[href="/clinica/hems-una-heredia/"]').filter({ visible: true }).first();
  await expect(clinic).toBeVisible();
  await clinic.click();
  await expect(page).toHaveURL(/\/clinica\/hems-una-heredia\/$/);
  await expect(strip).toBeInViewport();
  await expect(page.locator("#btn-open-report")).toBeDisabled();

  for (const path of ["/provincia/heredia/", "/zona/san-pablo-heredia/", "/blog/", "/blog/guias-por-especie/urgencias-en-perros/"]) {
    await page.goto(path);
    await expectStrip(page);
    for (const link of await page.locator("a[href]").evaluateAll((els) => els.map((el) => el.getAttribute("href") ?? ""))) {
      expect(link, path).not.toMatch(/^https?:\/\/(?:www\.)?vet24cr\.com(?:\/|$)/);
    }
    const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
    expect(canonical, path).toMatch(/^https:\/\/laboratorio\.vet24cr\.com\//);
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute("content", /^https:\/\/laboratorio\.vet24cr\.com\//);
  }
  expect(outside.filter((host) => !allowedExternal.test(host))).toEqual([]);
});

test("identidad visual: franja integrada, favicon, theme-color y sin solapes", async ({ page }) => {
  for (const theme of ["dark", "light"]) {
    await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
    await page.goto("/provincia/heredia/");
    const strip = await expectStrip(page);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#facc15");
    await expect(page.locator('meta[name="vet24-lab-build"]')).toHaveAttribute("content", new RegExp("^" + commit));
    await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveAttribute("href", "/favicon-lab.svg");
    await expect(page.locator('link[href*="fonts.googleapis"]')).toHaveCount(0);

    const colors = await strip.evaluate((el) => {
      const style = getComputedStyle(el);
      return [style.backgroundColor, style.color];
    });
    expect(colors).toEqual(["rgb(250, 204, 21)", "rgb(17, 24, 39)"]);

    // La franja es el primer elemento de la cabecera fija y nada se le superpone.
    const box = (await strip.boundingBox())!;
    expect(box.y).toBeLessThanOrEqual(1);
    const viewport = page.viewportSize()!;
    expect(box.width).toBeGreaterThanOrEqual(viewport.width - 1);
    const covering = await strip.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const points = [[r.left + 4, r.top + r.height / 2], [r.left + r.width / 2, r.top + r.height / 2], [r.right - 4, r.top + r.height / 2]];
      return points.map(([x, y]) => {
        const hit = document.elementFromPoint(x, y);
        return hit && (hit === el || el.contains(hit)) ? null : hit?.outerHTML.slice(0, 80);
      }).filter(Boolean);
    });
    expect(covering).toEqual([]);
    const logo = (await page.locator("#nav-logo").boundingBox())!;
    expect(logo.y).toBeGreaterThanOrEqual(box.y + box.height - 0.5);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    // Sin rueda del ratón: WebKit móvil no la admite.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(strip).toBeInViewport();
  }
});

test("accesibilidad WCAG 2.1 AA (axe) en temas claro y oscuro", async ({ page }) => {
  for (const theme of ["dark", "light"]) {
    await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
    for (const path of ["/", "/provincia/heredia/", "/clinica/hems-una-heredia/", "/blog/guias-por-especie/urgencias-en-perros/", "/privacidad/", "/admin/"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      const summary = result.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", ")}`);
      expect(summary, `${theme} ${path}`).toEqual([]);
    }
  }
});

test("mapa con Leaflet local y solo teselas OSM como tráfico externo", async ({ page, baseURL, request }) => {
  const outside = await recordExternal(page, baseURL);
  await page.goto("/provincia/heredia/");
  await page.evaluate(() => (window as unknown as { __triggerMapInitialization: () => Promise<void> }).__triggerMapInitialization());
  await page.waitForFunction(() => Boolean((window as unknown as { __vet24L?: unknown }).__vet24L));
  const script = page.locator('script[src="/vendor/leaflet/1.9.4/leaflet.js"]');
  await expect(script).toHaveCount(1);
  const css = page.locator('link[href="/vendor/leaflet/1.9.4/leaflet.css"]');
  await expect(css).toHaveCount(1);
  for (const [asset, element] of [["/vendor/leaflet/1.9.4/leaflet.js", script], ["/vendor/leaflet/1.9.4/leaflet.css", css]] as const) {
    const body = await (await request.get(asset)).body();
    const integrity = "sha256-" + createHash("sha256").update(body).digest("base64");
    await expect(element).toHaveAttribute("integrity", integrity);
  }
  expect((await request.get("/vendor/leaflet/1.9.4/images/marker-icon.png")).status()).toBe(200);
  // Cerrar la página con peticiones en vuelo hacia wrangler dev puede tumbarlo; esperar a que se calme.
  await page.waitForLoadState("networkidle");
  expect(outside.filter((host) => !allowedExternal.test(host))).toEqual([]);
});

test("integraciones prohibidas ausentes en el navegador", async ({ page, baseURL }) => {
  const outside = await recordExternal(page, baseURL);
  for (const path of ["/", "/clinica/hems-una-heredia/", "/blog/guias-por-especie/urgencias-en-perros/"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const found = await page.evaluate(() => ({
      ezoic: "ezstandalone" in window,
      scripts: [...document.scripts].map((s) => s.src).filter((src) => /ezojs|ezoic|linkzip|turnstile|googletagmanager|google-analytics|jsdelivr/i.test(src)),
      turnstile: document.querySelectorAll(".cf-turnstile, iframe[src*='challenges.cloudflare.com']").length,
      linkzip: [...document.querySelectorAll("a[href]")].filter((a) => /linkzip/i.test((a as HTMLAnchorElement).href)).length,
    }));
    expect(found, path).toEqual({ ezoic: false, scripts: [], turnstile: 0, linkzip: 0 });
  }
  expect(outside.filter((host) => !allowedExternal.test(host))).toEqual([]);
});

test("respuestas informativas tras autenticación, conservando códigos y cabeceras", async ({ page, request }) => {
  const disabled = await page.goto("/admin/");
  expect(disabled?.status()).toBe(404);
  await expect(page).toHaveTitle(/^\[LAB\] Ruta deshabilitada/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ruta deshabilitada en el laboratorio");
  await expect(page.getByRole("note", { name: "Aviso de entorno" })).toBeInViewport();
  await expect(page.getByRole("link", { name: "Volver al inicio del laboratorio" })).toHaveAttribute("href", "/");

  const api = await request.get("/api/report-incorrect");
  expect(api.status()).toBe(404);
  expect(api.headers()["content-type"]).toContain("application/json");
  expect(await api.json()).toMatchObject({ status: 404, entorno: "laboratorio" });

  const write = await request.post("/api/report-incorrect", { data: {} });
  expect(write.status()).toBe(405);
  expect(write.headers()["allow"]).toBe("GET, HEAD");
  expect(await write.json()).toMatchObject({ status: 405, error: "El laboratorio es de solo lectura" });

  const broken = await request.get("/%E0%A4%A");
  expect(broken.status()).toBe(400);
  expect(await broken.text()).toContain("Dirección no válida");

  for (const res of [api, write, broken]) {
    const headers = res.headers();
    expect(headers["x-robots-tag"]).toBe(noIndex);
    expect(headers["cache-control"]).toBe("private, no-store");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("SAMEORIGIN");
    expect(headers["x-vet24-lab-build"]).toMatch(new RegExp("^" + commit));
  }
});

test("sin autenticación: 403 vacío, sin pistas del build ni del contenido", async ({ request, baseURL }) => {
  // En modo local el Worker solo acepta loopback; cualquier otro Host equivale a una petición sin Access.
  const port = new URL(baseURL!).port;
  for (const host of ["laboratorio.vet24cr.com", "evil.example"]) {
    for (const [method, path] of [["GET", "/admin/"], ["GET", "/"], ["POST", "/api/report-incorrect"], ["GET", "/api/catalog.json"]]) {
      const res = await request.fetch(path, { method, headers: { Host: `${host}:${port}` }, maxRedirects: 0 });
      expect(res.status(), `${host} ${method} ${path}`).toBe(403);
      expect((await res.body()).length).toBe(0);
      expect(res.headers()["x-vet24-lab-build"]).toBeUndefined();
      expect(res.headers()["x-robots-tag"]).toBe(noIndex);
      expect(res.headers()["allow"]).toBeUndefined();
    }
  }
});

test("Worker y assets aplican aislamiento, noindex y D1 sintética", async ({ request }) => {
  for (const path of ["/favicon.svg", "/favicon-lab.svg", "/favicon-lab.ico", "/apple-touch-icon-lab.png", "/api/catalog.json", "/robots.txt"]) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(200);
    expect(res.headers()["x-robots-tag"]).toBe(noIndex);
    expect(res.headers()["cache-control"]).toBe("private, no-store");
  }
  expect(await (await request.get("/favicon.svg")).text()).toBe(await (await request.get("/favicon-lab.svg")).text());
  expect(await (await request.get("/robots.txt")).text()).toBe("User-agent: *\nDisallow: /\n");
  expect((await request.get("/bYGTqKejFfRi68RErzFLGqIqZFTeBIAyeDtj57Znqg.txt")).status()).toBe(404);

  for (const path of ["/admin", "/admin/", "/%61dmin", "/api/admin", "/api/admin/",
    "/api/cron-check-links", "/api/report-incorrect/", "/sitemap.xml", "/sitemap-index.xml",
    "/ads.txt", "/no-existe-laboratorio/"]) {
    const res = await request.get(path, { maxRedirects: 0 });
    expect(res.status(), path).toBe(404);
    expect(res.headers()["x-robots-tag"], path).toBe(noIndex);
  }

  for (const path of ["/api/report-incorrect", "/api/admin/reports", "/api/cron-check-links",
    "/__astro_prerender", "/__astro_static_paths"]) {
    expect((await request.post(path)).status(), path).toBe(405);
  }
  const discovery = await request.get("/.well-known/api-catalog");
  expect(await discovery.text()).toContain("https://laboratorio.vet24cr.com/api/catalog.json");
  const openapi = await request.get("/api/openapi.json");
  expect(await openapi.json()).toMatchObject({ servers: [{ url: "https://laboratorio.vet24cr.com" }] });
  expect(await (await request.get("/auth.md")).text()).toContain("Cloudflare Access");
  for (const path of ["/llms.txt", "/api/readme.md", "/.well-known/api-catalog", "/api/catalog.json", "/api/openapi.json"]) {
    expect(await (await request.get(path)).text(), path).not.toMatch(/https?:\/\/(?:www\.)?vet24cr\.com(?![a-z0-9.-])/);
  }
  const fixture = await request.get("/api/status-override?slug=lab-clinica-sintetica");
  expect(fixture.status()).toBe(200);
  expect(await fixture.json()).toMatchObject({
    success: true, override: { is_temporarily_closed: true, revision: 1, override_status_text: "SIMULACIÓN · cierre de prueba" },
  });
});
