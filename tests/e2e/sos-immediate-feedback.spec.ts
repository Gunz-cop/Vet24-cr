import { test as base, expect } from '../../playwright.config';
import type { Page } from '@playwright/test';

// Regresión: en un iPhone, el botón «Emergencia» del encabezado necesitó tres o cuatro
// pulsaciones. Una sola debe iniciar el flujo y verse de inmediato, aunque la ubicación
// siga en camino. Todas las posiciones son ficticias.
const USER = { latitude: 9.93, longitude: -84.09 };

// En el proyecto de iPhone (WebKit, pantalla táctil) se pulsa con `tap`, como un dedo, y se
// usa la pantalla del perfil; en Chromium de escritorio, clic y una pantalla de móvil.
const test = base.extend<{ press: (selector: string) => Promise<void> }>({
  viewport: async ({ viewport, hasTouch }, use) => {
    await use(hasTouch ? viewport : { width: 390, height: 844 });
  },
  press: async ({ page, hasTouch }, use) => {
    await use(selector => (hasTouch ? page.tap(selector) : page.click(selector)));
  },
});

type Geo = { calls: { sos: boolean }[]; setPermission: (state: PermissionState) => void; deliver: (i: number, lat: number, lng: number) => void; fail: (i: number) => void };
const geoCalls = (page: Page) => page.evaluate(() => (window as any).__geo.calls as { sos: boolean }[]);
const sosCalls = async (page: Page) => (await geoCalls(page)).filter(call => call.sos).length;

// Retiene cada petición de ubicación. Las del SOS se distinguen por exigir alta precisión.
async function holdGeolocation(page: Page, permission: PermissionState) {
  await page.addInitScript((state) => {
    const callbacks: [PositionCallback, PositionErrorCallback | null | undefined][] = [];
    const calls: { sos: boolean }[] = [];
    navigator.geolocation.getCurrentPosition = (ok, ko, options) => {
      callbacks.push([ok, ko]);
      calls.push({ sos: options?.enableHighAccuracy === true });
    };
    // «granted» lanza la autolocalización al cargar; «denied» la evita.
    let current = state;
    navigator.permissions.query = async () => ({ state: current } as PermissionStatus);
    (window as any).__geo = {
      calls,
      setPermission: (next: PermissionState) => { current = next; },
      deliver: (i: number, latitude: number, longitude: number) =>
        callbacks[i][0]({ coords: { latitude, longitude } } as GeolocationPosition),
      fail: (i: number) => callbacks[i][1]?.({ code: 3, message: 'timeout' } as GeolocationPositionError),
    } satisfies Geo;
  }, permission);
}

const deliver = (page: Page, index: number) =>
  page.evaluate(([i, lat, lng]) => (window as any).__geo.deliver(i, lat, lng), [index, USER.latitude, USER.longitude]);

// Mediodía de un miércoles en Costa Rica: siempre hay clínicas abiertas.
test.beforeEach(async ({ page, press }) => {
  await page.clock.install({ time: new Date('2026-06-24T18:00:00.000Z') });
});

test('una pulsación responde de inmediato aunque la ubicación siga pendiente', async ({ page, press }) => {
  await holdGeolocation(page, 'denied');
  await page.goto('/', { waitUntil: 'load' });
  await press('#btn-sos-emergency');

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

test('pulsar varias veces no reinicia la búsqueda en curso', async ({ page, press }) => {
  await holdGeolocation(page, 'denied');
  await page.goto('/', { waitUntil: 'load' });
  for (let i = 0; i < 4; i++) await press('#btn-sos-emergency');
  await expect(page.locator('#sos-pending-card')).toBeVisible();
  expect(await sosCalls(page)).toBe(1);
});

test('una pulsación anterior a la carga del panel no se pierde', async ({ page, press }) => {
  await holdGeolocation(page, 'denied');
  // Red móvil lenta: el botón ya se ve, pero los módulos aún no han llegado.
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/_astro/*.js', async route => { await held; await route.continue(); });
  await page.goto('/', { waitUntil: 'commit' });
  await press('#btn-sos-emergency');
  await expect(page.locator('#btn-sos-emergency')).toHaveAttribute('aria-busy', 'true', { timeout: 1000 });

  release();
  await expect(page.locator('#sos-pending-card')).toBeVisible();
  expect(await sosCalls(page)).toBe(1);
});

test('la autolocalización tardía no oculta la recomendación de emergencia', async ({ page, press }) => {
  await holdGeolocation(page, 'granted');
  await page.goto('/', { waitUntil: 'load' });
  await expect.poll(async () => (await geoCalls(page)).length).toBe(1);
  await press('#btn-sos-emergency');
  await expect.poll(() => sosCalls(page)).toBe(1);

  await deliver(page, 1);
  await expect(page.locator('#sos-emergency-card')).toBeVisible();
  await deliver(page, 0);
  await expect(page.locator('#sos-emergency-card')).toBeVisible();
});

test('si el navegador nunca responde, avisa y permite reintentar', async ({ page, press }) => {
  await holdGeolocation(page, 'denied');
  await page.goto('/', { waitUntil: 'load' });
  await press('#btn-sos-emergency');
  await expect.poll(() => sosCalls(page)).toBe(1);
  await page.clock.fastForward(13000);
  await expect(page.locator('#sos-highlight-container')).toContainText('No pudimos acceder a tu ubicación');

  await press('#btn-sos-emergency');
  await expect.poll(() => sosCalls(page)).toBe(2);
  // La respuesta tardía de la búsqueda abandonada no pisa la nueva.
  await page.evaluate(() => (window as any).__geo.fail(0));
  await expect(page.locator('#sos-pending-card')).toBeVisible();
  await deliver(page, 1);
  await expect(page.locator('#sos-emergency-card')).toBeVisible();
});

test('desde una ficha, una pulsación lleva al flujo de emergencia en la portada', async ({ page, press }) => {
  await holdGeolocation(page, 'denied');
  await page.goto('/clinica/hospital-vet-santamaria-alajuela/', { waitUntil: 'domcontentloaded' });
  await press('#btn-sos-emergency');
  await page.waitForURL(url => url.searchParams.get('sos') === 'true', { waitUntil: 'load' });
  await expect(page.locator('#sos-pending-card')).toBeVisible();
  expect(await sosCalls(page)).toBe(1);
});

test('con el aviso de permiso abierto no dice que falló: sigue esperando', async ({ page, press }) => {
  await holdGeolocation(page, 'denied');
  await page.goto('/', { waitUntil: 'load' });
  // El permiso aún no se ha respondido; cambiarlo tras cargar evita la autolocalización.
  await page.evaluate(() => (window as any).__geo.setPermission('prompt'));
  await press('#btn-sos-emergency');
  await expect.poll(() => sosCalls(page)).toBe(1);
  await page.clock.fastForward(13000);

  await expect(page.locator('#sos-pending-hint')).toContainText('Seguimos esperando tu ubicación');
  await expect(page.locator('#sos-highlight-container')).not.toContainText('No pudimos acceder');
  await expect(page.locator('#btn-sos-emergency')).toHaveAttribute('aria-busy', 'true');

  // La persona acepta el permiso: llega la recomendación.
  await deliver(page, 0);
  await expect(page.locator('#sos-emergency-card')).toBeVisible();
});

test('si el aviso de permiso sigue abierto demasiado tiempo, avisa y libera el botón', async ({ page, press }) => {
  await holdGeolocation(page, 'denied');
  await page.goto('/', { waitUntil: 'load' });
  await page.evaluate(() => (window as any).__geo.setPermission('prompt'));
  await press('#btn-sos-emergency');
  await expect.poll(() => sosCalls(page)).toBe(1);

  const container = page.locator('#sos-highlight-container');
  await expect.poll(async () => {
    await page.clock.fastForward(5000);
    return container.textContent();
  }, { timeout: 15000 }).toContain('No pudimos acceder a tu ubicación');
  await expect(page.locator('#btn-sos-emergency')).not.toHaveAttribute('aria-busy', 'true');
});

test('si la persona se desplazó mientras esperaba, la ubicación tardía no la sube de golpe', async ({ page, press, hasTouch }) => {
  await holdGeolocation(page, 'denied');
  await page.goto('/', { waitUntil: 'load' });
  await press('#btn-sos-emergency');
  await expect(page.locator('#sos-pending-card')).toBeInViewport();

  // Baja a mirar la lista de abiertas.
  const scrollY = () => page.evaluate(() => window.scrollY);
  // Que termine el desplazamiento suave hasta el aviso antes de mover la página.
  const stable = async () => {
    let last = -1;
    await expect.poll(async () => { const now = await scrollY(); const same = now === last; last = now; return same; },
      { intervals: [200] }).toBe(true);
    return last;
  };
  const before = await stable();
  if (hasTouch) {
    // Playwright no arrastra con el dedo en WebKit móvil (ni rueda): se reproduce lo que
    // genera un arrastre, `touchmove` en la página y el desplazamiento resultante.
    await page.evaluate(() => {
      document.body.dispatchEvent(new Event('touchmove', { bubbles: true }));
      window.scrollBy(0, 1500);
    });
  } else {
    await page.mouse.move(195, 400);
    await page.mouse.wheel(0, 1500);
  }
  await expect.poll(scrollY).toBeGreaterThan(before + 500);
  const browsing = await stable();

  await deliver(page, 0);
  await expect(page.locator('#sos-emergency-card')).toBeAttached();
  // Un desplazamiento suave hacia arriba tardaría unos cientos de milisegundos en notarse.
  await page.waitForTimeout(1000);
  expect(await scrollY()).toBeGreaterThanOrEqual(browsing - 10);
  await expect(page.locator('#btn-sos-emergency')).not.toHaveAttribute('aria-busy', 'true');
});
