import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLegacySchedule, parseScheduleToRules, getOpeningHoursFromSchedule, type LegacyScheduleResult } from '../../src/lib/schedule.ts';
import { evaluateScheduleAttr } from '../../src/lib/schedule-attr.ts';

// Entrega 2 (plan del motor de fichas, «Resolver el horario»): los 24 textos reales que el
// lector descartaba. Cada patrón se lee sin inventar horas; un anuncio de urgencias o guardia
// es un reclamo aparte que nunca abre la puerta (la decisión de disponibilidad es de la Entrega 4).
const at = (day: number, h: number, m = 0) => ({ day, hour: h + m / 60 });
const state = (text: string, day: number, h: number, m = 0) => evaluateScheduleAttr(parseScheduleToRules(text), at(day, h, m)).state;
function read(text: string) {
  const result: LegacyScheduleResult = parseLegacySchedule(text);
  assert.notEqual(result.status, 'invalid', `${text}: ${JSON.stringify(result.diagnostics)}`);
  if (result.status === 'invalid') throw new Error('Unreachable');
  return result;
}
const open = (start: number, end: number) => ({ kind: 'open', intervals: [{ start, end }] });

test('teléfono anotado («Cel: …») es una nota: no cambia el horario ni marca urgencias', () => {
  for (const text of ['L-S 8am-7pm | Cel: 8390-4481', 'L-S 8am-7pm | Tel: 2222 3333']) {
    const r = read(text);
    assert.equal(r.status, 'parsed');
    assert.deepEqual(r.notes.map(n => n.code), ['contact_phone']);
    assert.deepEqual(r.claims, []);
    assert.deepEqual(r.schedule.days[1], open(480, 1140));
    assert.equal(r.schedule.days[0].kind, 'unknown');
    assert.equal(parseScheduleToRules(text), '1:8-19,2:8-19,3:8-19,4:8-19,5:8-19,6:8-19');
    assert.equal(state(text, 5, 22), 'CLOSED', 'sin anuncio de urgencias, fuera de horario está cerrada');
  }
});

test('teléfono de emergencias: reclamo por llamada, sin alcance horario; fuera de horario por confirmar', () => {
  const text = 'L-S 8am-8pm | Emergencias: 8854-6926';
  const r = read(text);
  assert.deepEqual(r.claims.map(c => [c.scope.kind, c.channel, c.phone]), [['unspecified', 'call', '8854-6926']]);
  assert.equal(state(text, 5, 10), 'OPEN');
  assert.equal(state(text, 5, 22), 'UNCONFIRMED');
  assert.equal(state(text, 6, 2), 'UNCONFIRMED');
  const unknownWeek = read('Consultar horario | Emergencias: 8817-0000');
  assert.equal(unknownWeek.status, 'unconfirmed');
  assert.equal(unknownWeek.claims.length, 1);
  assert.equal(parseScheduleToRules('Consultar horario | Emergencias: 8817-0000'), '');
});

test('«Emergencias 24/7» es un reclamo, no horario: nunca abre de noche ni sustituye la semana', () => {
  for (const text of ['Emergencias 24/7', 'L-D 24h Emergencias', '24/7 Urgencias (De 6pm a 6am atendemos emergencias)', 'L-D 24h (Llamar para emergencias nocturnas)']) {
    const r = read(text);
    assert.equal(r.status, 'unconfirmed', text);
    assert.equal(r.claims[0].scope.kind, 'always', text);
    assert.equal(parseScheduleToRules(text), '', text);
    for (const h of [2, 10, 22]) assert.equal(state(text, 5, h), 'UNCONFIRMED', `${text} ${h}h`);
  }
  assert.equal(read('L-D 24h (Llamar para emergencias nocturnas)').claims[0].channel, 'call');
  assert.equal(read('Emergencias 24/7').claims[0].channel, 'unspecified');
});

test('horario ordinario + emergencias 24/7: abierta en horario, por confirmar fuera (nunca cerrada ni abierta)', () => {
  const cases: [string, number, number][] = [
    ['L-D 8am-8pm | Emergencias 24/7 perros y gatos', 0, 1200],
    ['L-S 8am-8pm | D 8am-7pm | Emergencias 24/7', 1, 1200],
    ['L-D 8am-6pm | Emergencias 24/7 por llamada', 0, 1080],
    ['L-V 8am-7pm | S 8am-5:30pm | Emergencias 24/7 por llamada', 1, 1140],
  ];
  for (const [text, day, end] of cases) {
    const r = read(text);
    assert.equal(r.status, 'parsed', text);
    assert.deepEqual(r.schedule.days[day], open(480, end), text);
    assert.equal(r.claims.length, 1, text);
    assert.equal(r.claims[0].scope.kind, 'always');
    assert.match(parseScheduleToRules(text), /^~/);
    assert.equal(state(text, day, 10), 'OPEN', text);
    assert.equal(state(text, day, 23), 'UNCONFIRMED', text);
    assert.equal(state(text, (day + 1) % 7, 2), 'UNCONFIRMED', text);
  }
  assert.equal(read(cases[0][0]).claims[0].species, 'perros y gatos');
  assert.equal(read(cases[2][0]).claims[0].channel, 'call');
  // Villa Mascotas no declara el domingo: sigue desconocido, no cerrado.
  assert.equal(read(cases[3][0]).schedule.days[0].kind, 'unknown');
  assert.deepEqual(read(cases[3][0]).schedule.days[6], open(480, 1050));
  // Con aviso de urgencias no se publica horario para Google (como en producción) hasta la Entrega 4.
  for (const [text] of cases) assert.deepEqual(getOpeningHoursFromSchedule(text), [], text);
});

test('«24/7 — Diurno L-S»: lo diurno es horario; el 24/7 sin servicio declarado queda como reclamo', () => {
  const text = '24/7 — Diurno L-S 9am-6pm';
  const r = read(text);
  assert.deepEqual(r.notes.map(n => n.code), ['daytime_label']);
  assert.deepEqual(r.claims.map(c => c.scope.kind), ['always']);
  assert.deepEqual(r.schedule.days[3], open(540, 1080));
  assert.equal(r.schedule.days[0].kind, 'unknown');
  assert.equal(state(text, 3, 10), 'OPEN');
  assert.equal(state(text, 3, 2), 'UNCONFIRMED');
  // Sin la etiqueta «Diurno», un «24/7» suelto entre segmentos sigue siendo texto no entendido.
  assert.equal(parseLegacySchedule('L-S 9am-6pm | 24/7').status, 'invalid');
});

test('Gocha: puerta cerrada el domingo y guardia nocturna por teléfono coexisten', () => {
  const text = 'L-S 8:30am-6:30pm · Dom cerrado — urgencias nocturnas por teléfono';
  const r = read(text);
  assert.deepEqual(r.schedule.days[1], open(510, 1110));
  assert.equal(r.schedule.days[0].kind, 'closed');
  assert.deepEqual(r.claims.map(c => [c.scope.kind, c.channel]), [['night', 'call']]);
  assert.equal(state(text, 2, 9), 'OPEN');
  assert.equal(state(text, 2, 22), 'UNCONFIRMED', 'la guardia confirmada es de la Entrega 4');
  assert.equal(state(text, 2, 8), 'UNCONFIRMED');
  // La raya con espacios separa frases; un guion entre horas sigue siendo un intervalo.
  assert.deepEqual(read('L-D 8:00am - 8:00pm').schedule.days[4], open(480, 1200));
});

test('urgencias acotadas a días y horas («S-D solo emergencias 10am-5pm») no abren el fin de semana', () => {
  const text = 'L-V 9am-7pm | S-D solo emergencias 10am-5pm';
  const r = read(text);
  assert.deepEqual(r.claims.map(c => c.scope), [{ kind: 'hours', days: [6, 0], start: 600, end: 1020 }]);
  assert.equal(r.schedule.days[6].kind, 'unknown');
  assert.equal(state(text, 6, 12), 'UNCONFIRMED');
  assert.equal(state(text, 3, 10), 'OPEN');
});

test('«D y feriados»: el domingo se lee; los feriados quedan como nota sin inventar excepciones', () => {
  const text = 'L-V 8am-9pm | S 9am-7pm | D y feriados 9am-5pm';
  const r = read(text);
  assert.deepEqual(r.notes.map(n => n.code), ['holidays_like_day']);
  assert.deepEqual(r.schedule.days[0], open(540, 1020));
  assert.deepEqual(r.schedule.exceptions, []);
  assert.deepEqual(r.claims, []);
  assert.equal(state(text, 0, 22), 'CLOSED');
});

test('«Citas L-D todo el año» es cita previa por día; la conjetura «posiblemente cierra» se descarta', () => {
  const r = read('24/7 emergencias | Citas L-D todo el año');
  assert.ok(r.schedule.days.every(d => d.kind === 'appointment'));
  assert.equal(r.status, 'unconfirmed');
  assert.equal(r.claims.length, 1);
  for (const text of ['Horario a confirmar (posiblemente cierra ~19:00)', 'Horario a confirmar (posiblemente cierra ~20:00)']) {
    const t = read(text);
    assert.equal(t.status, 'unconfirmed');
    assert.deepEqual(t.notes.map(n => n.code), ['tentative_hours_ignored']);
    assert.ok(t.schedule.days.every(d => d.kind === 'unknown'));
  }
});

test('la marca ~ del atributo: inválida sola o repetida; dentro del horario no cambia nada', () => {
  assert.deepEqual(evaluateScheduleAttr('~', at(1, 9)), { state: 'UNCONFIRMED', reason: 'invalid' });
  assert.deepEqual(evaluateScheduleAttr('~~1:8-17', at(1, 9)), { state: 'UNCONFIRMED', reason: 'invalid' });
  assert.equal(evaluateScheduleAttr('~1:8-17', at(1, 9)).state, 'OPEN');
  assert.deepEqual(evaluateScheduleAttr('~1:8-17', at(1, 18)), { state: 'UNCONFIRMED', reason: 'unknown' });
  assert.deepEqual(evaluateScheduleAttr('~1:8-17', at(2, 9)), { state: 'UNCONFIRMED', reason: 'unknown' });
  assert.equal(evaluateScheduleAttr('~5:22-2', at(6, 1)).state, 'OPEN');
});

test('CLI de horarios en modo prueba: no escribe nada, es repetible y explica cada ficha', async () => {
  const { execFileSync } = await import('node:child_process');
  const status = () => execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8' });
  const before = status();
  const run = () => execFileSync(process.execPath, ['scripts/clinics/horarios-dry-run.ts', '--no-base', '--json', '--slug', 'veterinaria-gocha-santo-domingo'], { encoding: 'utf8' });
  const first = run();
  assert.equal(run(), first, 'dos ejecuciones iguales dan el mismo resultado');
  assert.equal(status(), before, 'el modo prueba no escribe en el repositorio');
  const report = JSON.parse(first);
  assert.equal(report.mode, 'dry-run');
  assert.equal(report.clinics.length, 1);
  const [gocha] = report.clinics;
  assert.equal(gocha.proposed.status, 'parsed');
  assert.deepEqual(gocha.proposed.claims.map((c: { scope: { kind: string } }) => c.scope.kind), ['night']);
  assert.ok(gocha.reasons.some((r: string) => r.includes('Entrega 4')));
  assert.deepEqual(gocha.states.map((s: { proposed: string }) => s.proposed), ['OPEN', 'UNCONFIRMED', 'UNCONFIRMED', 'UNCONFIRMED']);
  assert.equal(report.totals.length, 4);
});

test('marca ~: «24/7» escrito junto a un aviso nunca sale «Abierto», y Google no recibe horario', () => {
  const text = 'L-D 24/7 | Emergencias 24/7';
  assert.equal(parseScheduleToRules(text), '~24h');
  for (let day = 0; day < 7; day++) for (const hour of [0, 3, 10, 22]) {
    assert.deepEqual(evaluateScheduleAttr('~24h', at(day, hour)), { state: 'UNCONFIRMED', reason: 'unknown' });
  }
  assert.equal(evaluateScheduleAttr('24h', at(0, 3)).state, 'OPEN');
  assert.deepEqual(getOpeningHoursFromSchedule(text), []);
  // Sin aviso, el horario sigue llegando a Google como antes.
  assert.equal(getOpeningHoursFromSchedule('L-V 8am-5pm | Cel: 8390-1234').length, 5);
});
