import { expect, test } from "@playwright/test";

const tileUrl = /^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/;
const leafletJs = "/vendor/leaflet/1.9.4/leaflet.js";
const leafletCss = "/vendor/leaflet/1.9.4/leaflet.css";
const tile = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG1sAAAAASUVORK5CYII=", "base64");

for (const scenario of ["éxito", "teselas 503", "teselas lentas", "JS 503", "CSS 503", "JS lento"] as const) {
  test(`mapa del laboratorio · ${scenario}`, async ({ page, baseURL, isMobile }) => {
    const external: string[] = [];
    const assetRequests: string[] = [];
    const referers: (string | undefined)[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });

    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === baseURL) {
        if ([leafletJs, leafletCss].includes(url.pathname)) assetRequests.push(url.pathname);
        if ((scenario === "JS 503" && url.pathname === leafletJs) ||
            (scenario === "CSS 503" && url.pathname === leafletCss)) return route.fulfill({ status: 503 });
        if (scenario === "JS lento" && url.pathname === leafletJs) {
          await held;
          return route.abort();
        }
        return route.continue();
      }

      external.push(url.href);
      if (!tileUrl.test(url.href)) return route.abort();
      referers.push((await request.allHeaders()).referer);
      if (scenario === "teselas lentas") await held;
      if (scenario !== "éxito") return route.fulfill({ status: 503 });
      return route.fulfill({ body: tile, contentType: "image/png", headers: { "cache-control": "public, max-age=604800" } });
    });

    try {
      const response = await page.goto("/?prueba=privada", { waitUntil: "domcontentloaded" });
      expect(response?.headers()["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      expect(response?.headers()["cache-control"]).toBe("private, no-store");
      const toggle = page.locator(isMobile ? "#btn-toggle-mapa-mobile" : "#toggle-mapa-btn");
      if (isMobile) {
        await expect(page.locator("#mapa-wrapper")).toBeHidden();
        expect(assetRequests).toEqual([]);
        expect(external).toEqual([]);
        await toggle.click();
      }

      const status = page.locator("#mapa-status");
      const markers = page.locator(".leaflet-marker-icon");
      const assetFailed = ["JS 503", "CSS 503", "JS lento"].includes(scenario);
      if (scenario === "éxito") {
        await expect(page.locator(".leaflet-tile-loaded").first()).toBeVisible();
        const attribution = page.locator(".leaflet-control-attribution");
        await expect(attribution).toBeVisible();
        await expect(attribution).toContainText("© OpenStreetMap contributors");
        await expect(attribution.getByRole("link", { name: "OpenStreetMap" })).toHaveAttribute("href", "https://www.openstreetmap.org/copyright");
        await expect(status).toHaveText("");
      } else if (assetFailed) {
        await expect(status).toContainText("Mapa no disponible", { timeout: 17000 });
        expect(external).toEqual([]);
        await expect(markers).toHaveCount(0);
      } else {
        await expect(status).toContainText("Fondo del mapa no disponible", { timeout: 17000 });
        await expect(markers.first()).toBeVisible();
        await expect(page.locator(".leaflet-tile")).toHaveCount(0);
        await page.getByRole("button", { name: "Zoom in" }).click();
      }

      await expect(page.locator("#mapa-loading")).toBeHidden();
      if (!assetFailed) {
        expect(external.length).toBeGreaterThan(0);
        expect(external.every((url) => tileUrl.test(url))).toBe(true);
        expect(referers.every((referer) => referer === baseURL + "/")).toBe(true);
      }
      if (scenario !== "éxito") {
        const counts = [assetRequests.length, external.length];
        await toggle.click();
        await toggle.click();
        await expect(status).toContainText(/no disponible/);
        expect([assetRequests.length, external.length]).toEqual(counts);
      }
      await page.getByRole("searchbox").fill("hems");
      const clinic = page.locator('a[href="/clinica/hems-una-heredia/"]').filter({ visible: true }).first();
      await clinic.click();
      await expect(page).toHaveURL(/\/clinica\/hems-una-heredia\/$/);
    } finally {
      release();
    }
  });
}
