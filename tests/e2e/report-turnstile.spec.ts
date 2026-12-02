import { test, expect } from '../../playwright.config';

// El script de Turnstile se intercepta y se simula el widget: la prueba no depende
// de que el navegador de pruebas llegue a challenges.cloudflare.com.
const FAKE_TURNSTILE = `
  window.__ts = { renders: 0, resets: 0, cb: null };
  window.turnstile = {
    render(el, opts) {
      window.__ts.renders++;
      window.__ts.cb = opts.callback;
      window.__ts.sitekey = opts.sitekey;
      return 'fake-widget';
    },
    reset() { window.__ts.resets++; },
  };
`;

test.describe('Reporte de dato incorrecto con Turnstile', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/challenges.cloudflare.com/turnstile/v0/api.js**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/javascript', body: FAKE_TURNSTILE }),
    );
  });

  test('no envía sin token y avisa; con token envía turnstileToken', async ({ page }) => {
    const bodies: Record<string, unknown>[] = [];
    await page.route('**/api/report-incorrect', async (route) => {
      bodies.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
    });

    await page.goto('/clinica/hems-una-heredia/');
    await page.click('#btn-open-report');
    await page.fill('#report-description', 'El horario de los domingos es incorrecto.');

    await page.click('#btn-submit-report');
    await expect(page.locator('#error-captcha')).toBeVisible();
    expect(bodies).toHaveLength(0);

    await page.evaluate(() => (window as any).__ts.cb('TOKEN-DE-PRUEBA'));
    await expect(page.locator('#error-captcha')).toBeHidden();
    await page.click('#btn-submit-report');
    await expect(page.locator('#report-success-msg')).toBeVisible();
    expect(bodies).toHaveLength(1);
    expect(bodies[0].turnstileToken).toBe('TOKEN-DE-PRUEBA');
  });

  test('tras un error del servidor reinicia el widget y exige otro token', async ({ page }) => {
    let calls = 0;
    await page.route('**/api/report-incorrect', async (route) => {
      calls++;
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'CAPTCHA' }) });
    });
    page.on('dialog', (d) => d.dismiss());

    await page.goto('/clinica/hems-una-heredia/');
    await page.click('#btn-open-report');
    await page.fill('#report-description', 'Dato incorrecto');
    await page.evaluate(() => (window as any).__ts.cb('TOKEN-1'));
    const resetsBefore = await page.evaluate(() => (window as any).__ts.resets);
    await page.click('#btn-submit-report');
    await expect.poll(() => calls).toBe(1);
    await expect.poll(() => page.evaluate(() => (window as any).__ts.resets)).toBeGreaterThan(resetsBefore);

    // El token ya no sirve: otro envío sin token nuevo no llega al servidor.
    await expect(page.locator('#btn-submit-report')).toBeEnabled();
    await page.click('#btn-submit-report');
    await expect(page.locator('#error-captcha')).toBeVisible();
    expect(calls).toBe(1);
  });
});
