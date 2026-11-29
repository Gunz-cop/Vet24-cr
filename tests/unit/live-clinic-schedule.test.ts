import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateLiveClinicSchedule, type LiveOverride } from '../../src/lib/live-overrides-client.ts';
import { loadClinicOverrides } from '../../src/lib/clinic-overrides-batch.ts';
import { normalizeClinicLink } from '../../src/lib/clinic-links.ts';
import { emptySchedule } from '../../src/lib/clinic-schema.ts';

const date = new Date('2026-11-30T03:01:00Z'); // Domingo 21:01 en Costa Rica.
const schedule = emptySchedule();
schedule.days[0] = { kind: 'open', intervals: [{ start: 0, end: 1440 }] };
const snapshot = { available: true, checkedAt: date.toISOString(), items: new Map<string, LiveOverride>() };

test('una lectura vigente permite apertura, un fallo conserva el cierre y después exige verificación', () => {
  assert.equal(evaluateLiveClinicSchedule(schedule, 'sede', snapshot, date).state, 'OPEN');
  const failure = { ...snapshot, available: false, items: new Map(snapshot.items) };
  assert.equal(evaluateLiveClinicSchedule(schedule, 'sede', failure, date).state, 'UNCONFIRMED');
  failure.items.set('sede', { slug: 'sede', temporarilyClosed: true, schedule: null, message: null, expiresAt: '2026-11-30T03:02:00Z', revision: 4 });
  assert.equal(evaluateLiveClinicSchedule(schedule, 'sede', failure, date).state, 'CLOSED');
  assert.equal(evaluateLiveClinicSchedule(schedule, 'sede', failure, new Date('2026-11-30T03:02:00Z')).state, 'UNCONFIRMED');
  assert.equal(evaluateLiveClinicSchedule(schedule, 'sede', snapshot, new Date(date.getTime() + 60_001)).state, 'UNCONFIRMED');
});

test('el lote filtra slugs y avisos vencidos y limita las propiedades que salen de D1', async () => {
  const row = { clinic_slug: 'sede', is_temporarily_closed: 0, override_status_text: 'Aviso', schedule_json: JSON.stringify(schedule), expires_at: '2026-12-01 00:00:00', revision: 3, updated_by: 'privado' };
  const db = { prepare: () => ({ all: async () => ({ success: true, results: [row, { ...row, clinic_slug: 'otro' }, { ...row, expires_at: '2020-01-01 00:00:00' }] }) }) } as unknown as D1Database;
  const batch = await loadClinicOverrides(db, new Set(['sede']), date);
  assert.deepEqual(batch.items, [{ slug: 'sede', temporarilyClosed: false, message: 'Aviso', schedule, expiresAt: '2026-12-01T00:00:00.000Z', revision: 3 }]);
  assert.equal(evaluateLiveClinicSchedule(emptySchedule('closed'), 'sede', { ...snapshot, items: new Map([['sede', batch.items[0]]]) }, date).state, 'OPEN');
});

test('los perfiles heredados se normalizan sin aceptar botones para compartir o dominios ajenos', () => {
  assert.equal(normalizeClinicLink('instagram', '@clinica.cr'), 'https://instagram.com/clinica.cr');
  assert.equal(normalizeClinicLink('web', 'clinica.example'), 'https://clinica.example/');
  assert.equal(normalizeClinicLink('facebook', 'facebook.com/share/legado'), 'https://facebook.com/share/legado');
  for (const bad of ['javascript:alert(1)', 'https://facebook.com.ajeno.example/sede', 'https://www.facebook.com/sharer/sharer.php?u=ejemplo', 'https://www.facebook.com@ajeno.example/perfil']) {
    assert.equal(normalizeClinicLink('facebook', bad), null);
  }
});
