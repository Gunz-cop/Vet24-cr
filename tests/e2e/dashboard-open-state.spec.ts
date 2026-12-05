import { test, expect } from '../../playwright.config';

// AUD-SITE-01/02: directory cards use the published hours only, in Costa Rica time,
// whatever the browser's time zone is. Costa Rica is UTC-6 with no daylight saving.
test.use({ timezoneId: 'Asia/Tokyo' });

const cr = (local: string) => new Date(Date.parse(`${local}:00Z`) + 6 * 3600_000); // CR local wall time -> instant
const badge = (page: import('@playwright/test').Page, slug: string) => page.locator(`#clinicas-grid article[data-slug="${slug}"] [data-status-for]`);

async function openAt(page: import('@playwright/test').Page, local: string) {
  await page.clock.setFixedTime(cr(local));
  await page.goto('/');
  await expect(badge(page, 'veterinaria-palmares-palmares')).toBeVisible();
}

// veterinaria-palmares-palmares: L-S 7am-12md, 1:30pm-6pm (split shift, emergencias24h false).
test('split shift: open in both intervals, closed only in the pause and at the exact closing minute', async ({ page }) => {
  for (const [local, expected] of [
    ['2026-12-07T07:00', 'Abierto ahora'], ['2026-12-07T11:59', 'Abierto ahora'], ['2026-12-07T12:00', 'Cerrado ahora'],
    ['2026-12-07T13:29', 'Cerrado ahora'], ['2026-12-07T13:30', 'Abierto ahora'], ['2026-12-07T15:30', 'Abierto ahora'],
    ['2026-12-07T17:59', 'Abierto ahora'], ['2026-12-07T18:00', 'Cerrado ahora'], ['2026-12-09T03:00', 'Cerrado ahora'],
  ] as const) {
    await openAt(page, local);
    await expect(badge(page, 'veterinaria-palmares-palmares'), local).toHaveText(expected);
  }
});

test('an omitted day is "por confirmar", not closed (Sunday has no published hours)', async ({ page }) => {
  await openAt(page, '2026-12-06T10:00');
  await expect(badge(page, 'veterinaria-palmares-palmares')).toHaveText('Horario por confirmar');
});

// medical-pets-cartago and veterinaria-donde-chiza-27-abril declare emergencias24h but their text is not a 24/7 schedule.
test('a declared emergency service is never shown as "open now" without published hours', async ({ page }) => {
  await openAt(page, '2026-12-09T03:00');
  for (const slug of ['medical-pets-cartago', 'veterinaria-donde-chiza-27-abril']) {
    const card = page.locator(`#clinicas-grid article[data-slug="${slug}"]`);
    await expect(card, slug).toHaveAttribute('data-247', 'true');
    await expect(card, slug).toHaveAttribute('data-is-open', 'false');
    await expect(badge(page, slug), slug).toHaveText('Horario por confirmar');
  }
});

test('the open-now filter excludes clinics whose only claim is the emergency flag', async ({ page }) => {
  await openAt(page, '2026-12-09T03:00');
  const open = await page.locator('#clinicas-grid article[data-is-open="true"]').evaluateAll(els => els.map(e => e.getAttribute('data-slug')));
  expect(open).not.toContain('medical-pets-cartago');
  expect(open).not.toContain('veterinaria-donde-chiza-27-abril');
});

test('the clinic page agrees with the directory: same resolver, same Costa Rica clock', async ({ page }) => {
  const detail = () => page.locator('[data-detail-status="inline"]');
  for (const [local, expected] of [['2026-12-07T12:30', 'Cerrado ahora'], ['2026-12-07T15:30', 'Abierto ahora'], ['2026-12-06T10:00', 'Horario por confirmar · Llamar']] as const) {
    await page.clock.setFixedTime(cr(local));
    await page.goto('/clinica/veterinaria-palmares-palmares/');
    await expect(detail(), local).toHaveText(expected);
  }
});
