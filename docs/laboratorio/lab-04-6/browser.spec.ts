import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

for (const theme of ["light", "dark"] as const) {
  test(`identidad y tema efectivo: ${theme}`, async ({ page, baseURL }, info) => {
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === baseURL || ["data:", "blob:"].includes(url.protocol)) return route.continue();
      return route.abort();
    });
    await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
    await page.goto("/provincia/heredia/");
    const html = page.locator("html");
    if (theme === "light") await expect(html).toHaveClass(/\blight\b/);
    else await expect(html).not.toHaveClass(/\blight\b/);

    const strip = page.getByRole("note", { name: "Aviso de entorno" });
    await expect(strip).toBeInViewport();
    await expect(strip).toHaveCSS("background-color", "rgb(250, 204, 21)");
    await expect(strip).toHaveCSS("color", "rgb(17, 24, 39)");
    await expect(page).toHaveTitle(/^\[LAB\]/);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#facc15");
    await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveAttribute("href", "/favicon-lab.svg");
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(result.violations.map(({ id }) => id)).toEqual([]);
    await page.screenshot({ path: info.outputPath("identidad.png"), animations: "disabled" });
  });
}

test("tráfico OSM en escritorio, sin descargar teselas", async ({ page, baseURL }, info) => {
  test.skip(info.project.use.isMobile === true, "La observación automática corresponde al mapa de escritorio");
  const external: string[] = [];
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === baseURL || ["data:", "blob:"].includes(url.protocol)) return route.continue();
    external.push(url.href);
    return route.abort();
  });
  await page.goto("/provincia/heredia/");
  const isTile = (url: string) => /^https:\/\/[abc]\.tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/.test(url);
  await expect.poll(() => external.some(isTile), { timeout: 8000 }).toBe(true);
  console.log(JSON.stringify({
    browser: info.project.name,
    tileHost: new URL(external.find(isTile)!).hostname,
    referrerPolicy: (await page.request.get("/")).headers()["referrer-policy"],
  }));
  expect(external.every(isTile)).toBe(true);
});

test("assets binarios y HEAD antes y después del control local", async ({ request, baseURL }) => {
  const assets = ["/favicon-lab.ico", "/vendor/leaflet/1.9.4/images/marker-icon.png", "/robots.txt"];
  for (const asset of assets) {
    const denial = await request.head(asset, { headers: { Host: `example.invalid:${new URL(baseURL!).port}` } });
    expect(denial.status(), asset).toBe(403);
    expect(denial.headers()["x-vet24-lab-build"], asset).toBeUndefined();
    const head = await request.head(asset);
    expect(head.status(), asset).toBe(200);
    expect((await head.body()).length, asset).toBe(0);
    expect(head.headers()["cache-control"], asset).toBe("private, no-store");
  }
});


test("contrato local de rutas y métodos", async ({ request }) => {
  const samples = [
    ["GET", "/%61dmin/", 404],
    ["GET", "/%41DMIN/", 404],
    ["GET", "/api//report-incorrect/", 404],
    ["GET", "/api%2Freport-incorrect/", 404],
    ["GET", "/%E0%A4%A", 400],
    ["HEAD", "/admin/", 404],
    ["POST", "/robots.txt", 405],
    ["OPTIONS", "/api/catalog.json", 405],
    ["PUT", "/api/status-override", 405],
    ["DELETE", "/api/status-override", 405],
  ] as const;
  for (const [method, path, status] of samples) {
    const response = await request.fetch(path, { method, maxRedirects: 0 });
    expect(response.status(), method + " " + path).toBe(status);
    expect(response.headers()["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
    if (status === 405) expect(response.headers()["allow"]).toBe("GET, HEAD");
    if (method === "HEAD") expect((await response.body()).length).toBe(0);
  }
});
