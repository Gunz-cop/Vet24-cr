import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const directory = "/experimental/";

test("combina búsqueda, provincia, cantón, modalidad y servicios y vuelve con los filtros", async ({ page }) => {
  await page.goto("/");
  const link = page.getByRole("link", { name: "Abrir directorio experimental" });
  await expect(link).toHaveAttribute("href", directory);
  const [response] = await Promise.all([page.waitForNavigation(), link.click()]);
  expect(response?.status()).toBe(200);
  expect(response?.headers()["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
  const search = page.getByRole("searchbox", { name: "Buscar por nombre" });
  const filters = page.locator("#directory-filter-panel");
  const count = page.getByRole("status");
  await expect(count).toHaveText("30 sucursales");
  await search.fill("Cometa");
  await expect(count).toHaveText("2 sucursales");
  if ((await filters.getAttribute("open")) === null) await filters.locator("summary").click();
  await page.getByRole("combobox", { name: "Provincia", exact: true }).selectOption("Heredia");
  const canton = page.getByRole("combobox", { name: "Cantón", exact: true });
  await expect(canton.locator('option[value="Alajuela/San Carlos"]')).toHaveCount(0);
  await canton.selectOption("Heredia/Belén");
  await page.getByRole("combobox", { name: "Modalidad de atención", exact: true }).selectOption("on-call");
  await page.getByRole("checkbox", { name: "Atención de emergencias" }).check();
  await page.getByRole("checkbox", { name: "Atención de animales exóticos" }).check();
  await expect(count).toHaveText("1 sucursal");
  const results = page.getByRole("list", { name: "Sucursales del directorio" });
  await expect(results.getByRole("listitem")).toHaveCount(1);
  const result = results.getByRole("listitem");
  await expect(result.getByText("Belén, Heredia")).toBeVisible();
  await expect(result.getByText("Llama antes de trasladarte.")).toBeVisible();
  await result.getByRole("link", { name: /Cometa · Estación/ }).click();
  await expect(page).toHaveURL(/\/experimental\/fichas\/red-vet-cometa\/estacion\/\?q=Cometa/);
  await expect(page.locator('a[href^="tel:"], a[href^="mailto:"]')).toHaveCount(0);
  const branches = page.getByRole("navigation", { name: "Elegir sucursal" });
  await expect(branches.getByRole("link", { name: "Estación" })).toHaveAttribute("aria-current", "page");
  await branches.getByRole("link", { name: "Llanura" }).click();
  await expect(page.getByText("Atención 24/7", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Buscar sucursales" }).click();
  await expect(search).toHaveValue("Cometa");
  await expect(count).toHaveText("1 sucursal");
  await page.getByRole("button", { name: "Limpiar filtros", exact: true }).click();
  await expect(count).toHaveText("30 sucursales");
  await expect(search).toBeFocused();
  await expect(page).toHaveURL(/\/experimental\/$/);
});

test("distingue información temporal y sin resultados en teclado y con reloj inyectado", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-08T14:00:00Z") });
  await page.goto(directory);
  const search = page.getByRole("searchbox");
  await search.fill("Lumen");
  const result = page.getByRole("list", { name: "Sucursales del directorio" }).getByRole("listitem");
  await expect(result.getByText("Abierto según horario registrado")).toBeVisible();
  await page.clock.setSystemTime(new Date("2026-12-09T04:00:00Z"));
  await page.clock.runFor(15000);
  await expect(result.getByText("Cerrado según horario registrado")).toBeVisible();
  await search.fill("Ventisca");
  await expect(result.getByText("Horario desconocido")).toBeVisible();
  await expect(result.getByText("Horario pendiente de confirmar")).toBeVisible();
  await expect(result.getByText("Sin fecha de verificación confirmada")).toHaveCount(2);
  await search.fill("Faro");
  await expect(result.getByText("Desactualizado").first()).toBeVisible();
  await search.fill("inexistente");
  await expect(page.getByRole("status")).toHaveText("0 sucursales");
  await expect(page.getByRole("heading", { name: "No encontramos sucursales con esos filtros" })).toBeVisible();
  const clear = page.getByRole("button", { name: "Limpiar filtros y ver todas" });
  await clear.focus();
  await page.keyboard.press("Enter");
  await expect(search).toBeFocused();
  await expect(page.getByRole("status")).toHaveText("30 sucursales");
});

test("muestra resultados en pantallas estrechas y mantiene los controles accesibles en ambos temas", async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(directory);
  const filters = page.locator("#directory-filter-panel");
  const first = page.getByRole("list", { name: "Sucursales del directorio" }).getByRole("listitem").first();
  await expect(first.getByRole("heading")).toBeInViewport();
  if (info.project.use.isMobile) {
    await expect(filters).not.toHaveAttribute("open", "");
    const search = await page.getByRole("searchbox").boundingBox();
    const bounds = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth,
    }));
    expect(search?.height).toBeGreaterThanOrEqual(44);
    expect(bounds.content).toBe(bounds.viewport);
    await filters.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("combobox", { name: "Provincia", exact: true })).toBeVisible();
  }
  const violations = () => new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect((await violations()).violations).toEqual([]);
  await page.getByRole("button", { name: "Tema claro" }).click();
  expect((await violations()).violations).toEqual([]);
});
