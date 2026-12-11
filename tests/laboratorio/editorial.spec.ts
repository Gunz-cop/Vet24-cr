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

async function openByField(page: Page, search: string, field: string) {
  await page.getByRole("button", { name: /Bandeja 37/ }).click();
  await page.getByRole("searchbox").fill(search);
  const proposal = items(page).filter({ has: page.getByText(field, { exact: true }) });
  await expect(proposal).toHaveCount(1);
  await proposal.click();
}

const preview = (page: Page) => detail(page).getByRole("button", { name: "Vista previa de la ficha", exact: true });
const fieldData = (page: Page, field: string) =>
  detail(page).locator(".preview-fields dt").getByText(field, { exact: true }).locator("xpath=following-sibling::dd[1]");

test("proyecta un alta sintética con dirección y disponibilidad desconocidas", async ({ page }) => {
  await openByField(page, "clínica demo aurora", "Nueva organización");
  await preview(page).click();
  await expect(detail(page).getByRole("heading", { name: /Nicoya/ })).toBeVisible();
  await expect(fieldData(page, "Dirección")).toHaveText("Desconocido");
  await expect(detail(page).locator(".preview-schedule-result")).toHaveText("Horario desconocido");
  await expect(page.getByRole("button", { name: "Exportar JSON" })).toBeDisabled();
});

test("el cierre aceptado prevalece sobre la semana y respeta los límites del calendario", async ({ page }, info) => {
  const accept = detail(page).getByRole("button", { name: "Aceptar", exact: true });
  await openByField(page, "faro horario semanal", "Horario semanal");
  await accept.click();
  await openByField(page, "faro horario especial", "Horario especial");
  await accept.click();
  await openByField(page, "faro excepción temporal", "Excepción temporal");
  await detail(page).getByText("Fuentes y evidencias (1)").click();
  await expect(detail(page).getByText(/Aviso ficticio de la sucursal · comunicado-faro/)).toBeVisible();
  await expect(detail(page).locator("blockquote")).toContainText("permanecerá cerrada");
  await detail(page).getByLabel("Nota editorial").fill("Comunicado sintético verificado.");
  await accept.click();
  await expect(detail(page).getByText("Aceptada", { exact: true })).toBeVisible();
  await preview(page).click();
  const day = detail(page).getByLabel("Fecha de evaluación"), time = detail(page).getByLabel("Hora de evaluación");
  const schedule = detail(page).locator(".preview-schedule-result");
  await expect(day).toHaveValue("2026-12-24");
  await expect(schedule).toHaveText("Cierre extraordinario");
  await expect(fieldData(page, "Horario semanal")).toContainText("Jueves · 08:00–17:00");
  await expect(fieldData(page, "Cierre extraordinario")).toContainText("Vigente hasta el 2027-01-02");
  await expect(fieldData(page, "Cierre extraordinario")).toContainText("Aviso ficticio de la sucursal · Observación 2026-12-04");
  await expect(fieldData(page, "Cierre extraordinario")).toContainText("Adquisición 2026-12-10");

  const capture = process.env.VET24_EDITORIAL_CAPTURES;
  if (capture && ["escritorio", "móvil"].includes(info.project.name)) {
    await mkdir(capture, { recursive: true });
    await schedule.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: join(capture, `${info.project.name === "móvil" ? "movil" : "escritorio"}-cierre.png`) });
  }

  await day.fill("2026-12-23");
  await time.fill("11:59");
  await expect(schedule).toHaveText("Abierto según horario registrado");
  await time.fill("12:00");
  await expect(schedule).toHaveText("Cerrado según horario registrado");
  await expect(fieldData(page, "Horario especial")).toContainText("08:00–12:00");
  await day.fill("2027-01-02");
  await expect(schedule).toHaveText("Cierre extraordinario");
  await day.fill("2027-01-04");
  await expect(schedule).toHaveText("Abierto según horario registrado");

  const json = await readEditorialExport(page, info);
  expect(json.decisiones).toContainEqual({
    propuesta: "actualizacion-horario:suc:clinica-faro/caribe:operacion.excepcion:c935c1ff",
    decision: "aceptar", nota: "Comunicado sintético verificado.",
  });
  expect(json.historial).toHaveLength(3);

  await detail(page).getByRole("link", { name: "Abrir ficha experimental actual" }).click();
  await expect(page).toHaveURL(/\/experimental\/fichas\/clinica-faro\//);
  await expect(page.getByRole("heading", { name: "Clínica Demo Faro" })).toBeVisible();
  await page.getByRole("link", { name: /Buscar sucursales/ }).click();
  await expect(page.getByRole("heading", { name: "Directorio veterinario experimental" })).toBeVisible();
  await page.getByRole("link", { name: "Abrir panel editorial" }).click();
  await expect(items(page)).toHaveCount(37);
  await expect(page.getByRole("button", { name: "Historial 3" })).toBeVisible();
});

test("representa contactos, identidad y servicios ampliados con incertidumbre por campo", async ({ page }) => {
  const accept = detail(page).getByRole("button", { name: "Aceptar", exact: true });
  await openByField(page, "solsticio instagram", "Instagram");
  await accept.click();
  await openByField(page, "solsticio whatsapp", "WhatsApp");
  await accept.click();
  await openByField(page, "solsticio coordenadas", "Coordenadas");
  await accept.click();
  await openByField(page, "solsticio distrito", "Distrito");
  await preview(page).click();
  await expect(fieldData(page, "Instagram")).toContainText("@solsticio.demo");
  await expect(fieldData(page, "WhatsApp")).toContainText("+506 0210-0099");
  await expect(fieldData(page, "WhatsApp")).toContainText(/Plazo de vigencia hasta el/);
  await expect(fieldData(page, "Coordenadas")).toContainText("10.2153, -83.7871");
  await expect(fieldData(page, "Distrito")).toContainText("Guápiles");
  await expect(fieldData(page, "Dirección")).toContainText("módulo Humedal");

  await openByField(page, "cometa cuidados intensivos", "Cuidados intensivos");
  await preview(page).click();
  await expect(fieldData(page, "Cuidados intensivos")).toContainText("Confirmado");
  await expect(fieldData(page, "Cuidados intensivos")).toContainText("Sitio web ficticio");

  await openByField(page, "órbita atención 24/7 presencial", "Atención 24/7 presencial");
  await accept.click();
  await preview(page).click();
  await expect(fieldData(page, "Presencial 24/7")).toContainText("No confirmado");
  await expect(fieldData(page, "Presencial 24/7")).toContainText("Sin plazo de vigencia registrado");
  await expect(detail(page).locator(".preview-schedule-result")).toHaveText("Atención bajo llamada");
  await expect(detail(page).getByText("Atención 24/7 confirmada", { exact: true })).toHaveCount(0);
  await expect(fieldData(page, "Facebook")).toContainText("@orbita.demo");

  await openByField(page, "nube teléfono", "Teléfono");
  await preview(page).click();
  await expect(fieldData(page, "Sitio web")).toContainText("https://nube.vet24-demo.invalid");
  await expect(fieldData(page, "Sitio web").getByRole("link")).toHaveCount(0);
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
