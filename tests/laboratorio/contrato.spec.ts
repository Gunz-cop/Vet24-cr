// LAB-05.2 · Los campos nuevos del contrato se muestran en las fichas y ningún contacto es accionable.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const demo = "/experimental/fichas/";

test("la ficha muestra identidad, ubicación, canales, atención, servicios adicionales y procedencia por campo", async ({ page }) => {
  await page.goto(`${demo}hospital-cobalto/`);
  const identity = page.getByRole("region", { name: "Identidad y ubicación" });
  for (const text of ["Cobalto Vet Demo", "Catedral", "9.9301, -84.0777", "org:hospital-cobalto", "suc:hospital-cobalto/central"]) {
    await expect(identity.getByText(text, { exact: true })).toBeVisible();
  }
  for (const [channel, value] of [
    ["phone", "+506 0211-0001"], ["whatsapp", "+506 0211-0002"], ["email", "cobalto@vet24-demo.invalid"],
    ["other", "Frecuencia de prueba 7"], ["website", "https://cobalto.vet24-demo.invalid"],
    ["facebook", "@cobalto.demo"], ["instagram", "@cobalto.demo"],
  ]) await expect(page.locator(`[data-channel="${channel}"]`).getByText(value, { exact: true })).toBeVisible();

  const attention = page.getByRole("region", { name: "Cómo atiende la sede" });
  await expect(attention.getByRole("listitem")).toHaveCount(4);
  await expect(attention.locator('[data-attention="effective"]').getByText("Confirmado", { exact: true })).toBeVisible();
  await expect(attention.locator('[data-attention="onCall"]').getByText("No ofrecido", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Cuidados intensivos" })).toBeVisible();

  const verification = page.getByRole("region", { name: "Información verificada" });
  await verification.getByText("Procedencia por campo").click();
  const field = verification.locator("dl > div").filter({ has: page.getByText("Modalidad de atención", { exact: true }) });
  await expect(field.getByText("Simulación de llamada", { exact: false })).toBeVisible();
  await expect(field.locator("[data-until] time")).toHaveAttribute("datetime", "2027-01-22");
});

test("los contactos son texto: ningún enlace de las fichas sale del laboratorio", async ({ page }) => {
  for (const path of ["hospital-cobalto/", "veterinaria-lumen/", "guardia-orbita/", "red-prisma/", "red-prisma/sur/", "consulta-nube/", "clinica-faro/"]) {
    await page.goto(demo + path);
    const hrefs = await page.locator("a[href]").evaluateAll((links) => links.map((link) => link.getAttribute("href")!));
    expect(hrefs.filter((href) => !/^(#|\/(?!\/))/.test(href)), path).toEqual([]);
    await expect(page.locator("[data-channel] a, [data-channel] button, main form")).toHaveCount(0);
  }
});

test("un cierre extraordinario y un horario especial sustituyen el horario semanal en su fecha", async ({ page }) => {
  const badge = page.locator("[data-schedule]").first();
  for (const [time, text] of [
    ["2026-12-23T16:00:00Z", "Abierto según horario registrado"],
    ["2026-12-24T20:00:00Z", "Cerrado según horario registrado"],
    ["2026-12-25T16:00:00Z", "Cierre extraordinario"],
  ]) {
    await page.clock.setFixedTime(new Date(time));
    await page.goto(`${demo}veterinaria-lumen/`);
    await expect(badge).toHaveText(text);
  }
  const calendar = page.getByRole("region", { name: "Cambios con fecha" });
  await expect(calendar.getByRole("listitem")).toHaveCount(3);
  await expect(calendar.locator("[data-change]").first()).toContainText("finalizado");
  await expect(calendar.locator('[data-change="closure"]')).not.toContainText("finalizado");
  await expect(page.locator("[data-expired-summary]")).toBeHidden();

  await page.clock.setFixedTime(new Date("2026-12-28T16:00:00Z"));
  await page.goto(`${demo}red-prisma/`);
  await expect(badge).toHaveText("Horario pendiente de confirmar");
});

test("los plazos de vigencia vencidos se señalan sin cambiar el estado registrado", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2027-02-15T16:00:00Z"));
  await page.goto(`${demo}hospital-cobalto/`);
  await expect(page.locator("[data-expired-summary]")).toContainText("superaron su plazo de vigencia");
  const verification = page.getByRole("region", { name: "Información verificada" });
  await verification.getByText("Procedencia por campo").click();
  const field = verification.locator("dl > div").filter({ has: page.getByText("Modalidad de atención", { exact: true }) });
  await expect(field).toContainText("vencido");
  await expect(field.getByText("Confirmado", { exact: true })).toBeVisible();
});

test("las fichas ampliadas no desbordan y cumplen WCAG con la procedencia abierta", async ({ page }) => {
  for (const colorScheme of ["light", "dark"] as const) for (const path of ["hospital-cobalto/", "red-prisma/"]) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.goto(demo + path);
    await page.locator("details").evaluateAll((items) => items.forEach((item) => { (item as HTMLDetailsElement).open = true; }));
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(violations.map(({ id, nodes }) => [id, nodes.map(({ target }) => target)]), `${path} ${colorScheme}`).toEqual([]);
  }
});
