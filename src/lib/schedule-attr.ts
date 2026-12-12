/**
 * Single resolver for the compact schedule attribute (`data-schedule`), shared
 * by the server (`evaluateSchedule`), the directory dashboard and the clinic
 * page. It has no dependencies so the browser bundles stay small.
 *
 * Contract (unchanged from the previous server evaluator):
 *  - the attribute lists only OPEN intervals: `days:start-end` with hours as
 *    decimals, days 0 (Sunday) to 6, ranges may wrap (`5-1`);
 *  - a day with no rule is UNCONFIRMED, never closed: an omitted day, an
 *    `unknown`/`appointment` day and (because the attribute is lossy) an
 *    explicit closed day all read "por confirmar";
 *  - on a day that has rules, a time outside every interval is CLOSED, so a
 *    split shift is open in either interval and closed only in the pause;
 *  - an interval with `end < start` crosses midnight and also opens the next day;
 *  - malformed, overlapping or over-long rules invalidate the whole attribute
 *    (UNCONFIRMED, reason `invalid`); an empty attribute is UNCONFIRMED.
 *  - a leading `~` (Entrega 2) marks a clinic that announces an emergency or
 *    on-call service: outside its listed intervals it is UNCONFIRMED, not CLOSED.
 *    The mark never opens anything; inside the intervals the rules above apply.
 *    `~24h` is UNCONFIRMED at all hours: with an announcement, a whole-day text is
 *    not taken as confirmed opening hours (Entrega 4 decides).
 * It never reads emergency flags: a declared emergency service is not opening hours.
 * Time is always Costa Rica civil time (UTC-6, no daylight saving), whatever the
 * browser's own time zone is.
 */
export type AttrState = 'OPEN' | 'CLOSED' | 'UNCONFIRMED';
export type AttrReason = 'scheduled' | 'unknown' | 'invalid';
export interface AttrEvaluation { state: AttrState; reason: AttrReason }
export interface CostaRicaTime { day: number; hour: number; minute: number }

export function getCostaRicaTime(date = new Date()): CostaRicaTime {
  const shifted = new Date(date.getTime() - 6 * 3600_000);
  return { day: shifted.getUTCDay(), hour: shifted.getUTCHours() + shifted.getUTCMinutes() / 60, minute: shifted.getUTCMinutes() };
}

const invalid: AttrEvaluation = { state: 'UNCONFIRMED', reason: 'invalid' };
const daysInRange = (start: number, end: number): number[] => {
  const days = [start];
  while (days.at(-1) !== end) days.push((days.at(-1)! + 1) % 7);
  return days;
};

export function evaluateScheduleAttr(attr: string, time: { day: number; hour: number } = getCostaRicaTime()): AttrEvaluation {
  if (!Number.isInteger(time.day) || time.day < 0 || time.day > 6 || !Number.isFinite(time.hour) || time.hour < 0 || time.hour >= 24) return invalid;
  if (!attr) return { state: 'UNCONFIRMED', reason: 'unknown' };
  const unknownOutside = attr.startsWith('~');
  if (unknownOutside) attr = attr.slice(1);
  if (!attr || attr.startsWith('~')) return invalid;
  if (attr === '24h') return unknownOutside ? { state: 'UNCONFIRMED', reason: 'unknown' } : { state: 'OPEN', reason: 'scheduled' };
  const week: { start: number; end: number }[][] = Array.from({ length: 7 }, () => []);
  for (const rule of attr.split(',')) {
    const match = /^(\d)(?:-(\d))?:(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(rule);
    if (!match || Number(match[1]) > 6 || Number(match[2] ?? match[1]) > 6) return invalid;
    const rawStart = Number(match[3]) * 60, rawEnd = Number(match[4]) * 60;
    const start = Math.round(rawStart), end = Math.round(rawEnd);
    if (Math.abs(rawStart - start) > 1e-7 || Math.abs(rawEnd - end) > 1e-7) return invalid;
    if (start < 0 || start > 1439 || end < 0 || end > 1440 || start === end) return invalid;
    for (const day of daysInRange(Number(match[1]), Number(match[2] ?? match[1]))) {
      if (end > start) week[day].push({ start, end });
      else { week[day].push({ start, end: 1440 }); if (end > 0) week[(day + 1) % 7].push({ start: 0, end }); }
    }
  }
  for (const intervals of week) {
    if (intervals.length > 8) return invalid;
    const sorted = [...intervals].sort((a, b) => a.start - b.start);
    for (let i = 1; i < sorted.length; i++) if (sorted[i].start < sorted[i - 1].end) return invalid;
  }
  const today = week[time.day];
  if (!today.length) return { state: 'UNCONFIRMED', reason: 'unknown' };
  const minute = Math.floor(time.hour * 60 + 1e-7);
  if (today.some(i => minute >= i.start && minute < i.end)) return { state: 'OPEN', reason: 'scheduled' };
  return unknownOutside ? { state: 'UNCONFIRMED', reason: 'unknown' } : { state: 'CLOSED', reason: 'scheduled' };
}
