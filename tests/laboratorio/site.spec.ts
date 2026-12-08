import { expect, test } from "@playwright/test";

const noIndex = "noindex, nofollow, noarchive";

test("directorio, filtro y ficha pública en el dispositivo", async ({ page, baseURL }) => {
  const outside: string[] = [];
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === baseURL) return route.continue();
    outside.push(url.hostname);
    return route.abort();
  });
  const response = await page.goto("/");
  expect(response?.headers()["x-robots-tag"]).toBe(noIndex);
  const notice = page.getByRole("complementary", { name: "Entorno experimental" });
  await expect(notice).toBeInViewport();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", noIndex);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://laboratorio.vet24cr.com/");

  const input = page.getByRole("searchbox");
  await input.fill("no existe vet24 fixture");
  await expect(page.getByText(/no encontramos veterinarias/i).first()).toBeVisible();
  await input.fill("hems");
  const clinic = page.locator('a[href="/clinica/hems-una-heredia/"]').filter({ visible: true }).first();
  await expect(clinic).toBeVisible();
  await clinic.click();
  await expect(page).toHaveURL(/\/clinica\/hems-una-heredia\/$/);
  await expect(notice).toBeInViewport();
  await expect(page.locator("#btn-open-report")).toBeDisabled();
  expect(outside.filter((name) => /vet24cr\.com|linkzip|cloudflare|ezo(ic|js)|google-analytics/.test(name))).toEqual([]);

  await page.goto("/provincia/heredia/");
  await expect(notice).toBeInViewport();
  await page.goto("/zona/san-pablo-heredia/");
  await expect(notice).toBeInViewport();
  await page.goto("/blog/");
  await expect(notice).toBeInViewport();
});

test("Worker y assets aplican aislamiento, noindex y D1 sintética", async ({ request }) => {
  for (const path of ["/favicon.svg", "/api/catalog.json", "/robots.txt"]) {
    const res = await request.get(path);
    expect(res.status()).toBe(200);
    expect(res.headers()["x-robots-tag"]).toBe(noIndex);
    expect(res.headers()["cache-control"]).toBe("private, no-store");
  }
  expect(await (await request.get("/robots.txt")).text()).toBe("User-agent: *\nDisallow: /\n");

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
  const fixture = await request.get("/api/status-override?slug=lab-clinica-sintetica");
  expect(fixture.status()).toBe(200);
  expect(await fixture.json()).toMatchObject({
    success: true, override: { is_temporarily_closed: true, revision: 1, override_status_text: "SIMULACIÓN · cierre de prueba" },
  });
});
