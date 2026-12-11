import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const demo = "/experimental/fichas/";
const scenarios = [
  ["hospital-cobalto", "Hospital Demo Cobalto", "Atención 24/7"],
  ["veterinaria-lumen", "Veterinaria Demo Lumen", "Horario extendido"],
  ["guardia-orbita", "Guardia Demo Órbita", "Urgencias bajo llamada"],
  ["red-prisma", "Red Veterinaria Demo Prisma", "Atención diurna"],
  ["consulta-nube", "Consulta Demo Nube", "Consulta con cita"],
  ["clinica-faro", "Clínica Demo Faro", "Disponibilidad actual sin confirmar"],
] as const;

test("el índice enlaza los seis escenarios y cada ficha vuelve a la comparación", async ({ page, baseURL }) => {
  const external: string[] = [];
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === baseURL) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });

  const response = await page.goto(demo);
  expect(response?.status()).toBe(200);
  expect(response?.headers()["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
  const cards = page.getByRole("list", { name: "Escenarios de demostración" });
  await expect(cards.getByRole("listitem")).toHaveCount(6);

  for (const [slug, name, availability] of scenarios) {
    const link = cards.getByRole("link", { name });
    await expect(link).toHaveAttribute("href", `${demo}${slug}/`);
    await link.click();
    await expect(page).toHaveURL(`${baseURL}${demo}${slug}/`);
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(page.getByText("Demostración con datos ficticios.", { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Disponibilidad de atención" }).getByText(availability, { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Atención de emergencias" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Comparar fichas" })).toHaveAttribute("href", demo);
    await page.getByRole("link", { name: "Comparar fichas" }).click();
  }
  expect(external).toEqual([]);
  expect((await page.request.get(`${demo}no-existe/`)).status()).toBe(404);
});

test("cambiar de sucursal actualiza ubicación, atención, horarios y contacto y permite un enlace directo", async ({ page }) => {
  await page.goto(`${demo}red-prisma/`);
  const branches = page.getByRole("navigation", { name: "Elegir sucursal" });
  await expect(branches.getByRole("link", { name: "Sede Este" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("Cartago, Cartago")).toBeVisible();
  await expect(page.getByText("prisma-este@vet24-demo.invalid")).toBeVisible();

  const hours = page.locator(".demo-hours");
  const summary = hours.locator("summary");
  await expect(hours.getByText("Domingo")).toBeHidden();
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(hours.locator("dt")).toHaveCount(7);
  await expect(hours.getByText("Cerrado")).toBeVisible();
  await summary.click();
  await expect(hours.getByText("Domingo")).toBeHidden();

  await branches.getByRole("link", { name: "Sede Sur" }).click();
  await expect(page).toHaveURL(/\/red-prisma\/sur\/$/);
  await expect(branches.getByRole("link", { name: "Sede Sur" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("Desamparados, San José")).toBeVisible();
  await expect(page.getByText("Atención 24/7", { exact: true })).toBeVisible();
  await expect(page.getByText("prisma-sur@vet24-demo.invalid")).toBeVisible();
  await page.reload();
  await expect(summary).toBeVisible();
  await summary.click();
  await expect(hours.getByText("24 horas", { exact: true })).toHaveCount(7);
});

test("distingue información pendiente, ausencia de evidencia, negativa explícita y referencias históricas", async ({ page }) => {
  await page.goto(`${demo}consulta-nube/`);
  await expect(page.getByRole("region", { name: "Disponibilidad de atención" }).getByText("No confirmado", { exact: true })).toBeVisible();
  const services = page.getByRole("region", { name: "Servicios de la sucursal" });
  const card = (name: string) => services.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
  await expect(card("Hospitalización").getByText("Desconocido", { exact: true })).toBeVisible();
  await expect(card("Hospitalización").getByText("No ofrecido", { exact: true })).toHaveCount(0);
  await expect(card("Cirugía").getByText("No ofrecido", { exact: true })).toBeVisible();
  await expect(page.getByText("No hay canales vigentes registrados.")).toBeVisible();
  const verification = page.getByRole("region", { name: "Información verificada" });
  await expect(verification.locator("time").first()).toHaveAttribute("datetime", "2026-12-08");
  await expect(verification.getByText("Atención de emergencias", { exact: true }).first()).toBeVisible();
  await verification.getByText("Procedencia por campo").click();
  await expect(verification.getByText("Sin fuente registrada").first()).toBeVisible();
  await expect(verification.getByText("Simulación de llamada", { exact: false }).first()).toBeVisible();

  await page.goto(`${demo}clinica-faro/`);
  await expect(page.getByText("Disponibilidad actual sin confirmar")).toBeVisible();
  await expect(page.getByText("Sin fecha confirmada")).toBeVisible();
  await page.getByText("Ver horarios semanales").click();
  await expect(page.getByText("Horario de referencia, pendiente de verificar.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Contacto simulado" }).getByText("Desactualizado")).toBeVisible();
  await expect(page.locator('a[href^="tel:"], a[href^="mailto:"]')).toHaveCount(0);

  await page.goto(`${demo}hospital-cobalto/`);
  await expect(verification.getByText("La sucursal tiene una respuesta documentada para todos los campos.")).toBeVisible();
});

test("mantiene la información prioritaria visible, admite tema persistente y cumple las reglas de axe", async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(`${demo}hospital-cobalto/`);
  const theme = page.getByRole("button", { name: "Tema claro" });
  await expect(theme).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("Atención 24/7", { exact: true })).toBeInViewport();
  await expect(page.getByRole("heading", { name: "Atención de emergencias" })).toBeInViewport();
  const violations = () => new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect((await violations()).violations).toEqual([]);

  await theme.click();
  await expect(theme).toHaveAttribute("aria-pressed", "true");
  expect((await violations()).violations).toEqual([]);
  await page.getByRole("link", { name: "Comparar fichas" }).click();
  await expect(page.locator("html")).toHaveClass("light");
  expect((await violations()).violations).toEqual([]);

  if (info.project.use.isMobile) {
    await page.goto(`${demo}red-prisma/`);
    const bounds = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth,
    }));
    expect(bounds.content).toBe(bounds.viewport);
    const target = await page.getByRole("link", { name: "Sede Sur" }).boundingBox();
    expect(target?.height).toBeGreaterThanOrEqual(44);
  }
});
