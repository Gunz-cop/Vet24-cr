import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { addScheduleInterval, evaluateSchedule, getCostaRicaTime, parseScheduleToRules } from '../../src/lib/schedule.ts';
import { emptySchedule, scheduleSchema } from '../../src/lib/clinic-schema.ts';
import { evaluateScheduleAttr } from '../../src/lib/schedule-attr.ts';

// AUD-SITE-01/02: one resolver for server and browsers; split shifts, no emergency inference.
const at = (day: number, h: number, m = 0) => ({ day, hour: h + m / 60 });
const state = (attr: string, day: number, h: number, m = 0) => evaluateScheduleAttr(attr, at(day, h, m)).state;

test('split shifts are open in both intervals and closed only in the pause (AUD-SITE-02)', () => {
  const attr = '1:7-12,1:13.5-18'; // Monday 07:00-12:00 and 13:30-18:00
  for (const [h, m, expected] of [[6, 59, 'CLOSED'], [7, 0, 'OPEN'], [11, 59, 'OPEN'], [12, 0, 'CLOSED'], [13, 29, 'CLOSED'],
    [13, 30, 'OPEN'], [14, 0, 'OPEN'], [15, 30, 'OPEN'], [17, 59, 'OPEN'], [18, 0, 'CLOSED']] as const)
    assert.equal(state(attr, 1, h, m), expected, `${h}:${m}`);
  // Another day with no rule is unconfirmed, never "closed".
  assert.equal(state(attr, 2, 10), 'UNCONFIRMED');
});

test('midnight crossing opens the next day and an omitted day stays unconfirmed', () => {
  // The serializer writes a 22:00-02:00 Friday shift as Friday 22-24 plus Saturday 0-2.
  const attr = '5:22-24,6:0-2';
  assert.equal(state(attr, 5, 21, 59), 'CLOSED');
  assert.equal(state(attr, 5, 22), 'OPEN');
  assert.equal(state(attr, 6, 1, 59), 'OPEN');
  assert.equal(state(attr, 6, 2), 'CLOSED');
  assert.equal(state(attr, 0, 1), 'UNCONFIRMED');
  // A raw end<start rule means the same thing.
  assert.equal(state('5:22-2', 6, 1), 'OPEN');
  assert.equal(state('5:22-2', 5, 23), 'OPEN');
});

test('unknown schedules, the 24h form and malformed rules', () => {
  assert.equal(evaluateScheduleAttr('', at(1, 10)).reason, 'unknown');
  assert.equal(state('24h', 3, 3), 'OPEN');
  for (const bad of ['1:8-8', '7:8-9', '1:8-25', 'x', '1:8-12,1:11-13', '1:8.0001-9', '1:-1-9'])
    assert.deepEqual(evaluateScheduleAttr(bad, at(1, 10)), { state: 'UNCONFIRMED', reason: 'invalid' }, bad);
  for (const bad of [at(-1, 1), at(7, 1), at(1, 24), at(1, NaN)]) assert.equal(evaluateScheduleAttr('1:8-9', bad).reason, 'invalid');
});

test('Costa Rica time does not depend on the process or browser time zone', () => {
  // 2026-12-05T05:59:59Z is Friday 23:59:59 in Costa Rica; 06:00:00Z is Saturday 00:00.
  assert.deepEqual([getCostaRicaTime(new Date('2026-12-05T05:59:59Z')).day, getCostaRicaTime(new Date('2026-12-05T06:00:00Z')).day], [5, 6]);
  const original = process.env.TZ;
  try {
    for (const tz of ['UTC', 'Asia/Tokyo', 'Pacific/Kiritimati', 'America/Los_Angeles']) {
      process.env.TZ = tz;
      const t = getCostaRicaTime(new Date('2026-12-07T14:00:00Z')); // Monday 08:00 in Costa Rica
      assert.deepEqual([t.day, t.hour], [1, 8], tz);
      assert.equal(evaluateSchedule('1:8-17', t).state, 'OPEN', tz);
    }
  } finally { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; }
});

test('an emergency flag never turns a schedule into "open": the parser ignores it', () => {
  for (const text of ['L-S 8am-6pm', '24/7 — Diurno L-S 9am-6pm', 'Consultar horario'])
    assert.equal(parseScheduleToRules(text, true), parseScheduleToRules(text, false), text);
  // A clinic that declares emergencias24h but only publishes daytime hours is closed at night, not open.
  const attr = parseScheduleToRules('L-S 8am-6pm', true);
  assert.equal(state(attr, 3, 3), 'CLOSED');
  assert.equal(state(attr, 0, 12), 'UNCONFIRMED');
  // Entrega 2: an emergency announced in the text is not opening hours either. Outside the
  // ordinary hours the clinic is "por confirmar" (never "abierto", never "cerrado").
  const announced = parseScheduleToRules('L-S 8am-6pm | Emergencias 24/7 por llamada');
  assert.equal(announced, '~1:8-18,2:8-18,3:8-18,4:8-18,5:8-18,6:8-18');
  assert.equal(state(announced, 3, 10), 'OPEN');
  assert.equal(state(announced, 3, 3), 'UNCONFIRMED');
  assert.equal(state(announced, 3, 22), 'UNCONFIRMED');
  assert.equal(state(announced, 0, 12), 'UNCONFIRMED');
});

// Reference implementation: the evaluator that used to live in schedule.ts.
function reference(attr: string, time: { day: number; hour: number }): string {
  if (!Number.isInteger(time.day) || time.day < 0 || time.day > 6 || !Number.isFinite(time.hour) || time.hour < 0 || time.hour >= 24) return 'UNCONFIRMED/invalid';
  if (!attr) return 'UNCONFIRMED/unknown';
  // Entrega 2: `~` = announced emergency/on-call service; outside the intervals it is unknown, never closed.
  if (attr.startsWith('~')) {
    const inner = attr.slice(1);
    if (!inner || inner.startsWith('~')) return 'UNCONFIRMED/invalid';
    if (inner === '24h') return 'UNCONFIRMED/unknown';
    const result = reference(inner, time);
    return result === 'CLOSED/scheduled' ? 'UNCONFIRMED/unknown' : result;
  }
  if (attr === '24h') return 'OPEN/scheduled';
  let schedule = emptySchedule();
  const days = (a: number, b: number) => { const out = [a]; while (out.at(-1) !== b) out.push((out.at(-1)! + 1) % 7); return out; };
  try {
    for (const rule of attr.split(',')) {
      const match = /^(\d)(?:-(\d))?:(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(rule);
      if (!match || Number(match[1]) > 6 || Number(match[2] ?? match[1]) > 6) throw new Error('Invalid rule');
      const rs = Number(match[3]) * 60, re = Number(match[4]) * 60, s = Math.round(rs), e = Math.round(re);
      if (Math.abs(rs - s) > 1e-7 || Math.abs(re - e) > 1e-7) throw new Error('Fractional minute');
      for (const d of days(Number(match[1]), Number(match[2] ?? match[1]))) schedule.days = addScheduleInterval(schedule, d, s, e, true).days;
    }
    const day = scheduleSchema.parse(schedule).days[time.day];
    const minute = Math.floor(time.hour * 60 + 1e-7);
    if (day.kind === 'unknown' || day.kind === 'appointment') return `UNCONFIRMED/${day.kind}`;
    if (day.kind === 'closed') return 'CLOSED/scheduled';
    return `${day.intervals.some(i => minute >= i.start && minute < i.end) ? 'OPEN' : 'CLOSED'}/scheduled`;
  } catch { return 'UNCONFIRMED/invalid'; }
}

test('the shared resolver answers exactly like the previous server evaluator on the real catalogue and on fuzzed attributes', () => {
  const texts = readdirSync('src/content/clinicas').filter(f => f.endsWith('.md')).map(f => /^horarioTexto:\s*"?(.*?)"?\s*$/m.exec(readFileSync(`src/content/clinicas/${f}`, 'utf8'))?.[1] ?? '');
  const attrs = new Set<string>(['', '24h', '1:7-12,1:13.5-18', '5:22-24,6:0-2', '5:22-2', '0-6:0-24', '5-1:8-17', '1:8-8', '1:8-12,1:11-13', '~', '~~1:8-17', '~24h', '~1:8-17', '~5:22-2', '~1:8-8', ...texts.map(t => parseScheduleToRules(t))]);
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const hours = [0, 0.5, 6, 7.25, 8, 9.5, 12, 13.5, 17, 18, 21, 22, 23.5, 24];
  for (let i = 0; i < 400; i++) {
    const rules = Array.from({ length: 1 + rnd(3) }, () => `${rnd(7)}${rnd(2) ? `-${rnd(7)}` : ''}:${hours[rnd(hours.length)]}-${hours[rnd(hours.length)]}`);
    attrs.add(rules.join(','));
  }
  assert.ok(attrs.size > 100);
  let compared = 0;
  for (const attr of attrs) for (let day = 0; day < 7; day++) for (let minute = 0; minute < 1440; minute += 15) {
    const time = { day, hour: minute / 60 };
    const ev = evaluateScheduleAttr(attr, time);
    assert.equal(`${ev.state}/${ev.reason}`, reference(attr, time), `${attr} d${day} m${minute}`);
    compared++;
  }
  assert.ok(compared > 50_000);
});
