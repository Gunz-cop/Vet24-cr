import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const route = "/experimental/editorial/";
const items = (page: Page) => page.locator("#proposals button");
const detail = (page: Page) => page.getByRole("region", { name: "Detalle de propuesta" });

async function readEditorialExport(page: Page, info: TestInfo) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Exportar JSON" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("vet24cr-decisiones-simuladas.json");
  const output = info.outputPath("vet24cr-decisiones-simuladas.json");
  await download.saveAs(output);
  return JSON.parse(await readFile(output, "utf8"));
}

async function openContradiction(page: Page) {
  await page.locator("#filters-title").click();
  await page.getByLabel("Tipo", { exact: true }).selectOption("contradiccion");
  await expect(items(page)).toHaveCount(2);
  await items(page).filter({ hasText: "Horario semanal" }).click();
  await expect(detail(page).getByRole("heading", { name: "Horario semanal", exact: true })).toBeFocused();
}

test.beforeEach(async ({ page }) => {
  const response = await page.goto(route);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Panel editorial" })).toBeVisible();
  await expect(items(page)).toHaveCount(37);
});

test("consulta la bandeja y combina los cinco filtros con la búsqueda", async ({ page }) => {
  await page.getByRole("button", { name: "7 Prioridad alta" }).click();
  await expect(items(page)).toHaveCount(7);
  await page.locator("#filters-title").click();
  await page.getByLabel("Organización", { exact: true }).selectOption({ label: "Hospital Demo Albor" });
  await page.getByLabel("Provincia", { exact: true }).selectOption({ label: "Cartago" });
  await page.getByLabel("Tipo", { exact: true }).selectOption("contradiccion");
  await page.getByLabel("Estado", { exact: true }).selectOption("pendiente");
  await page.getByRole("searchbox").fill("albor horario");
  await expect(items(page)).toHaveCount(1);
  await page.getByRole("searchbox").fill("sin resultados");
  await expect(page.getByText("No hay propuestas con estos filtros.")).toBeVisible();
  await page.getByRole("button", { name: "Limpiar filtros" }).click();
  await expect(items(page)).toHaveCount(37);
});

test("revisa evidencia, selecciona una alternativa, proyecta y exporta el historial", async ({ page }, info) => {
  const external: string[] = [];
  page.on("request", (request) => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== new URL(page.url()).origin) external.push(request.url());
  });
  await openContradiction(page);
  await expect(detail(page).getByRole("heading", { name: "Información actual" })).toBeVisible();
  await expect(detail(page).getByRole("heading", { name: "Versiones en conflicto" })).toBeVisible();
  await detail(page).getByText("Fuentes y evidencias (3)").click();
  await expect(detail(page).getByText("Observación", { exact: false }).first()).toBeVisible();
  await expect(detail(page).locator("blockquote")).toHaveCount(3);
  await detail(page).getByRole("button", { name: "Aceptar", exact: true }).click();
  await expect(detail(page).getByRole("alert")).toHaveText("Selecciona una alternativa para simular la aceptación.");
  const alternative = detail(page).getByRole("radio").first();
  await expect(alternative).toBeFocused();
  await alternative.press("Space");
  await expect(alternative).toBeChecked();
  await detail(page).getByLabel("Nota editorial").fill("Contraste revisado en la fuente sintética.");
  await detail(page).getByRole("button", { name: "Vista previa de la ficha", exact: true }).click();
  await expect(detail(page).getByRole("heading", { name: "Vista previa de la ficha" })).toBeFocused();
  await expect(detail(page).getByText(/Sábado · 09:00–14:00/)).toBeVisible();
  await detail(page).getByRole("button", { name: "Volver a la propuesta" }).click();
  await detail(page).getByRole("button", { name: "Aceptar", exact: true }).click();
  await expect(detail(page).getByText("Aceptada", { exact: true })).toBeVisible();
  await detail(page).getByRole("button", { name: "Rechazar", exact: true }).click();
  await expect(detail(page).getByText("Rechazada", { exact: true })).toBeVisible();
  await detail(page).getByRole("button", { name: "Aplazar", exact: true }).click();
  await expect(detail(page).getByText("Aplazada", { exact: true })).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Historial 3" }).click();
  const history = page.getByRole("region", { name: "Historial de decisiones" });
  await expect(history.getByRole("listitem")).toHaveCount(3);
  await expect(history.getByText("Contraste revisado en la fuente sintética.")).toHaveCount(3);
  await history.getByRole("button", { name: /Horario semanal.*Albor/ }).first().click();
  await expect(detail(page).getByLabel("Nota editorial")).toHaveValue("Contraste revisado en la fuente sintética.");
  await expect(detail(page).getByRole("radio").first()).toBeChecked();
  if (info.project.use.isMobile) {
    await detail(page).getByRole("button", { name: "Volver a la bandeja" }).click();
    await expect(items(page).filter({ hasText: /Horario semanal.*Albor/ }).filter({ hasText: "Contradicción" })).toBeFocused();
  }
  const json = await readEditorialExport(page, info);
  expect(json.simulacion).toBe(true);
  expect(json.decisiones).toHaveLength(1);
  expect(json.decisiones[0]).toMatchObject({ decision: "aplazar", nota: "Contraste revisado en la fuente sintética." });
  expect(json.historial.map((item: { decision: string }) => item.decision)).toEqual(["aceptar", "rechazar", "aplazar"]);
  expect(json.historial[0].opcion).toBe(0);
  expect(external).toEqual([]);
});

test("inspecciona campos vencidos y pendientes de verificar desde los indicadores", async ({ page }) => {
  await page.getByRole("button", { name: /Campos desactualizados/ }).click();
  const queue = page.getByRole("region", { name: "Cola de vigencia" });
  const stale = await queue.getByRole("listitem").count();
  expect(stale).toBeGreaterThan(0);
  await expect(queue.locator("li").getByText("Desactualizado", { exact: true })).toHaveCount(stale);
  await queue.getByRole("button", { name: "Ver propuesta" }).first().click();
  await expect(detail(page)).toBeVisible();
  await page.getByRole("button", { name: /Campos sin verificar/ }).click();
  await expect(queue.getByLabel("Estado del campo")).toHaveValue("sin-verificar");
  await expect(queue.getByText("Última confirmación sin registro").first()).toBeVisible();
});

test("proyecta un alta sintética y explica los campos sin representación", async ({ page }) => {
  await page.getByRole("searchbox").fill("clínica demo aurora");
  await items(page).filter({ hasText: "Nueva organización" }).click();
  await detail(page).getByRole("button", { name: "Vista previa de la ficha", exact: true }).click();
  await expect(detail(page).getByRole("heading", { name: /Nicoya/ })).toBeVisible();
  await expect(detail(page).getByText("Dirección por confirmar", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Exportar JSON" })).toBeDisabled();

  await page.getByRole("button", { name: /Bandeja 37/ }).click();
  await page.getByRole("searchbox").fill("faro horario especial");
  await items(page).filter({ hasText: "Horario especial" }).click();
  await detail(page).getByRole("button", { name: "Vista previa de la ficha", exact: true }).click();
  await expect(detail(page).getByText("Week no admite fechas especiales.")).toBeVisible();
});


test("accesibilidad en bandeja, comparación, vista previa, vigencia e historial", async ({ page }, info) => {
  const check = async () => {
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) }))).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  };
  const theme = page.getByRole("button", { name: "Tema oscuro" });
  const capture = process.env.VET24_EDITORIAL_CAPTURES;
  const screenshot = async (label: string) => {
    if (!capture || !["escritorio", "móvil"].includes(info.project.name)) return;
    await mkdir(capture, { recursive: true });
    const viewport = page.viewportSize()!;
    if (info.project.name === "escritorio") await page.setViewportSize({ width: 1440, height: 1000 });
    await page.evaluate((target) => {
      const element = target ? document.querySelector<HTMLElement>(target) : null;
      if (element) element.scrollIntoView({ block: "start" });
      else scrollTo(0, 0);
    }, label === "detalle-oscuro" && info.project.use.isMobile ? ".detail" : "");
    await page.screenshot({ path: join(capture, `${info.project.name === "móvil" ? "movil" : "escritorio"}-${label}.png`) });
    if (info.project.name === "escritorio") await page.setViewportSize(viewport);
  };

  await page.emulateMedia({ colorScheme: "light" });
  await expect(theme).toHaveAttribute("aria-pressed", "false");
  const skip = page.getByRole("link", { name: "Saltar al contenido" });
  if (info.project.name.startsWith("webkit")) await skip.focus();
  else await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  await skip.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await page.evaluate(() => scrollTo(0, 0));
  await check();
  await page.getByRole("main").blur();
  await screenshot("bandeja");
  await openContradiction(page);
  await detail(page).getByText("Fuentes y evidencias (3)").click();
  await check();
  await theme.click();
  await expect(theme).toHaveAttribute("aria-pressed", "true");
  await check();
  await detail(page).getByRole("heading", { name: "Horario semanal", exact: true }).scrollIntoViewIfNeeded();
  await screenshot("detalle-oscuro");
  await detail(page).getByRole("radio").first().check();
  await detail(page).getByRole("button", { name: "Vista previa de la ficha", exact: true }).click();
  await check();
  await page.getByRole("button", { name: "Vigencia", exact: true }).click();
  await check();
  await page.getByRole("button", { name: "Historial 0" }).click();
  await check();
  await page.reload();
  await expect(theme).toHaveAttribute("aria-pressed", "true");
});
