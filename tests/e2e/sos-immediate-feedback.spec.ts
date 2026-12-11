import { test, expect } from '../../playwright.config';
import type { Page } from '@playwright/test';

// Regresión: en un iPhone, el botón «Emergencia» del encabezado necesitó tres o cuatro
// pulsaciones. Una sola debe iniciar el flujo y verse de inmediato, aunque la ubicación
// siga en camino. Todas las posiciones son ficticias.
const USER = { latitude: 9.93, longitude: -84.09 };

test.use({ viewport: { width: 390, height: 844 } });

type Geo = { calls: { sos: boolean }[]; deliver: (i: number, lat: number, lng: number) => void; fail: (i: number) => void };
const geoCalls = (page: Page) => page.evaluate(() => (window as any).__geo.calls as { sos: boolean }[]);
const sosCalls = async (page: Page) => (await geoCalls(page)).filter(call => call.sos).length;

// Retiene cada petición de ubicación. Las del SOS se distinguen por exigir alta precisión.
async function holdGeolocation(page: Page, permission: 'granted' | 'denied') {
  await page.addInitScript((state) => {
    const callbacks: [PositionCallback, PositionErrorCallback | null | undefined][] = [];
    const calls: { sos: boolean }[] = [];
    navigator.geolocation.getCurrentPosition = (ok, ko, options) => {
      callbacks.push([ok, ko]);
      calls.push({ sos: options?.enableHighAccuracy === true });
    };
    // «granted» lanza la autolocalización al cargar; «denied» la evita.
    navigator.permissions.query = async () => ({ state } as PermissionStatus);
    (window as any).__geo = {
      calls,
      deliver: (i: number, latitude: number, longitude: number) =>
        callbacks[i][0]({ coords: { latitude, longitude } } as GeolocationPosition),
      fail: (i: number) => callbacks[i][1]?.({ code: 3, message: 'timeout' } as GeolocationPositionError),
    } satisfies Geo;
  }, permission);
}

const deliver = (page: Page, index: number) =>
  page.evaluate(([i, lat, lng]) => (window as any).__geo.deliver(i, lat, lng), [index, USER.latitude, USER.longitude]);

// Mediodía de un miércoles en Costa Rica: siempre hay clínicas abiertas.
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2026-06-24T18:00:00.000Z') });
});

test('una pulsación responde de inmediato aunque la ubicación siga pendiente', async ({ page }) => {
  await holdGeolocation(page, 'denied');
  await page.goto('/', { waitUntil: 'load' });
  await page.click('#btn-sos-emergency');

  await expect.poll(() => sosCalls(page)).toBe(1);
  const pending = page.locator('#sos-pending-card');
  await expect(pending).toBeVisible({ timeout: 1000 });
  await expect(pending).toBeInViewport();
  await expect(page.locator('#btn-sos-emergency')).toHaveAttribute('aria-busy', 'true');
  // Mientras tanto, la lista ya muestra solo clínicas abiertas.
  await expect(page.locator('#clinicas-grid article:not(.hidden)[data-is-open="false"]')).toHaveCount(0);

  await deliver(page, 0);
  await expect(page.locator('#sos-emergency-card')).toBeVisible();
  await expect(pending).toHaveCount(0);
  await expect(page.locator('#btn-sos-emergency')).not.toHaveAttribute('aria-busy', 'true');
});

test('pulsar varias veces no reinicia la búsqueda en curso', async ({ page }) => {
  await holdGeolocation(page, 'denied');
  await page.goto('/', { waitUntil: 'load' });
  for (let i = 0; i < 4; i++) await page.click('#btn-sos-emergency');
  await expect(page.locator('#sos-pending-card')).toBeVisible();
  expect(await sosCalls(page)).toBe(1);
});

test('una pulsación anterior a la carga del panel no se pierde', async ({ page }) => {
  await holdGeolocation(page, 'denied');
  // Red móvil lenta: el botón ya se ve, pero los módulos aún no han llegado.
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/_astro/*.js', async route => { await held; await route.continue(); });
  await page.goto('/', { waitUntil: 'commit' });
  await page.click('#btn-sos-emergency');
  await expect(page.locator('#btn-sos-emergency')).toHaveAttribute('aria-busy', 'true', { timeout: 1000 });

  release();
  await expect(page.locator('#sos-pending-card')).toBeVisible();
  expect(await sosCalls(page)).toBe(1);
});

test('la autolocalización tardía no oculta la recomendación de emergencia', async ({ page }) => {
  await holdGeolocation(page, 'granted');
  await page.goto('/', { waitUntil: 'load' });
  await expect.poll(async () => (await geoCalls(page)).length).toBe(1);
  await page.click('#btn-sos-emergency');
  await expect.poll(() => sosCalls(page)).toBe(1);

  await deliver(page, 1);
  await expect(page.locator('#sos-emergency-card')).toBeVisible();
  await deliver(page, 0);
  await expect(page.locator('#sos-emergency-card')).toBeVisible();
});

test('si el navegador nunca responde, avisa y permite reintentar', async ({ page }) => {
  await holdGeolocation(page, 'denied');
  await page.goto('/', { waitUntil: 'load' });
  await page.click('#btn-sos-emergency');
  await expect.poll(() => sosCalls(page)).toBe(1);
  await page.clock.fastForward(13000);
  await expect(page.locator('#sos-highlight-container')).toContainText('No pudimos acceder a tu ubicación');

  await page.click('#btn-sos-emergency');
  await expect.poll(() => sosCalls(page)).toBe(2);
  // La respuesta tardía de la búsqueda abandonada no pisa la nueva.
  await page.evaluate(() => (window as any).__geo.fail(0));
  await expect(page.locator('#sos-pending-card')).toBeVisible();
  await deliver(page, 1);
  await expect(page.locator('#sos-emergency-card')).toBeVisible();
});

test('desde una ficha, una pulsación lleva al flujo de emergencia en la portada', async ({ page }) => {
  await holdGeolocation(page, 'denied');
  await page.goto('/clinica/hospital-vet-santamaria-alajuela/', { waitUntil: 'domcontentloaded' });
  await page.click('#btn-sos-emergency');
  await page.waitForURL(url => url.searchParams.get('sos') === 'true', { waitUntil: 'load' });
  await page.clock.runFor(400);
  await expect(page.locator('#sos-pending-card')).toBeVisible();
  expect(await sosCalls(page)).toBe(1);
});
