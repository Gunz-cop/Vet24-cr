import test from 'node:test';
import assert from 'node:assert/strict';
import { planFieldReview, scoreAssertions, type Observation } from '../../scripts/clinics/field-review.ts';

const obs = (value: Observation['value'], state: Observation['state'] = 'reported', scope: Observation['scope'] = 'branch', sourceId = 'fixture'): Observation =>
  ({ value, state, scope, sourceId });

test('una fuente caducada o indisponible no reintroduce un sitio ni borra datos', () => {
  const current = null;
  const old = 'https://old.example';
  assert.equal(planFieldReview({ current, retiredValues: [old], observations: [obs(old)] }).reason, 'retired_value');
  assert.deepEqual(planFieldReview({ current, observations: [obs(old, 'invalid')] }).candidates, []);
  assert.equal(planFieldReview({ current: true, observations: [obs(false, 'unavailable')] }).action, 'keep');
  assert.equal(planFieldReview({ current, retiredValues: [old], observations: [obs(old, 'direct_reviewed')] }).action, 'review');
});

test('la corrección anterior sobre atención se protege de una fuente que contradice', () => {
  const input = { current: '24/7', protectedDecision: true, observations: [obs('09:00-21:00')] };
  assert.deepEqual(planFieldReview(input), { action: 'review', current: '24/7', candidates: ['09:00-21:00'], reason: 'protected_decision' });
  assert.equal(input.current, '24/7');
});

test('un contacto nuevo se propone, los candidatos incompatibles quedan en revisión', () => {
  assert.equal(planFieldReview({ current: '2222-0000', observations: [obs('2222-1111')] }).action, 'propose');
  assert.equal(planFieldReview({ current: '2222-0000', observations: [obs('2222-1111'), obs('2222-0000', 'reported', 'branch', 'other')] }).reason, 'conflict');
});

test('una señal de marca o de sede no resuelta no altera la ficha', () => {
  assert.equal(planFieldReview({ current: null, observations: [obs('https://brand.example', 'reported', 'brand'), obs('https://unknown.example', 'reported', 'unresolved')] }).action, 'keep');
});

test('las abstenciones no inflan la cobertura y no hay división por cero', () => {
  assert.deepEqual(scoreAssertions(['match','match','unknown','mismatch']), { total: 4, match: 2, mismatch: 1, unknown: 1, matchRate: 0.5, evaluatedAccuracy: 2/3 });
  assert.equal(scoreAssertions(['unknown']).evaluatedAccuracy, null);
  assert.equal(scoreAssertions([]).matchRate, null);
});
