import type { Page } from '@playwright/test';
import { expect } from '../../../playwright.config';

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Activa la ordenación por la posición del navegador y espera a que se aplique.
 *
 * Que haya insignias «A ~X km» visibles NO indica que la ordenación terminó: el
 * servidor ya las pinta con la ubicación aproximada por IP. La señal es el texto
 * del botón, que cambia en la misma tarea síncrona que reordena las tarjetas.
 *
 * La comprobación y el clic van en un solo `evaluate`: el botón es un conmutador,
 * y si la autolocalización terminara entre ambos, el clic desharía la ordenación.
 */
export async function sortByUserLocation(page: Page) {
  await page.locator('#btn-use-location').evaluate((button: HTMLElement) => {
    const text = document.getElementById('geo-btn-text')?.textContent ?? '';
    if (!/Ordenado|Obteniendo/.test(text)) button.click();
  });
  await expect(page.locator('#geo-btn-text')).toHaveText('Ordenado por cercanía', { timeout: 15000 });
}

/**
 * Lee las tarjetas visibles en una sola evaluación. Leer latitud y longitud en
 * llamadas separadas permite mezclar las de dos clínicas si la lista cambia en medio.
 */
export function readVisibleCards(page: Page) {
  return page.locator('#clinicas-grid article:not(.hidden)').evaluateAll(cards => cards.map(card => ({
    slug: card.getAttribute('data-slug') ?? '',
    lat: parseFloat(card.getAttribute('data-latitude') || '0'),
    lng: parseFloat(card.getAttribute('data-longitude') || '0'),
    badge: card.querySelector('[data-distance-for]')?.textContent?.trim() ?? '',
  })));
}

/** Distancias, en el orden mostrado, de las tarjetas visibles con coordenadas. */
export async function readVisibleDistances(page: Page, lat: number, lng: number) {
  return (await readVisibleCards(page))
    .filter(card => card.lat !== 0 && card.lng !== 0)
    .map(card => haversineKm(lat, lng, card.lat, card.lng));
}
