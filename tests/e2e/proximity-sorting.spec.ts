import { test, expect } from '../../playwright.config';
import { haversineKm, readVisibleCards, readVisibleDistances, sortByUserLocation } from './support/proximity';

// Posición ficticia del usuario.
const USER = { latitude: 9.93, longitude: -84.09 };

const ascending = (values: number[]) => values.every((value, i) => i === 0 || values[i - 1] <= value);

// Regresión del fallo intermitente de H42.1: «78,7 km antes que 3,7 km». La prueba
// leía la lista mientras llegaba la posición, porque las insignias de distancia del
// servidor (ubicación por IP) ya estaban visibles antes de ordenar.
test('la ordenación por cercanía solo se da por aplicada cuando llega la posición', async ({ page }) => {
  // Retiene la respuesta de geolocalización para decidir cuándo llega.
  await page.addInitScript(() => {
    const pending: PositionCallback[] = [];
    navigator.geolocation.getCurrentPosition = success => { pending.push(success); };
    (window as any).__deliverPosition = (coords: { latitude: number; longitude: number }) => {
      pending.splice(0).forEach(success => success({ coords } as GeolocationPosition));
    };
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });

  // Reproduce lo que sirve el borde cuando la IP está al norte del país: insignias
  // visibles y primero las clínicas del norte, sin depender de dónde corra la prueba.
  await page.locator('#clinicas-grid').evaluate(grid => {
    const latitude = (card: Element) => parseFloat(card.getAttribute('data-latitude') || '0');
    Array.from(grid.querySelectorAll('article'))
      .sort((a, b) => latitude(b) - latitude(a))
      .forEach(card => {
        const badge = card.querySelector('[data-distance-for]');
        if (badge) {
          badge.textContent = 'A ~1.0 km';
          badge.classList.remove('hidden');
        }
        grid.appendChild(card);
      });
  });
  const before = await readVisibleCards(page);

  let applied = false;
  const sorting = sortByUserLocation(page).then(() => { applied = true; });

  // Posición en camino: hay insignias visibles, pero la lista aún no está ordenada.
  await expect(page.locator('#geo-btn-text')).toHaveText('Obteniendo ubicación…');
  await expect(page.locator('[data-distance-for]').first()).toBeVisible();
  expect(ascending(await readVisibleDistances(page, USER.latitude, USER.longitude))).toBe(false);
  expect(applied).toBe(false);

  await page.evaluate(coords => (window as any).__deliverPosition(coords), USER);
  await sorting;

  const after = await readVisibleCards(page);
  const located = after.filter(card => card.lat !== 0 && card.lng !== 0);
  expect(located.length).toBeGreaterThan(1);
  expect(after.map(card => card.slug).sort()).toEqual(before.map(card => card.slug).sort());
  expect(ascending(await readVisibleDistances(page, USER.latitude, USER.longitude))).toBe(true);
  for (const card of located) {
    const km = haversineKm(USER.latitude, USER.longitude, card.lat, card.lng);
    expect(card.badge, card.slug).toBe(`A ~${km.toFixed(1)} km`);
  }
});
