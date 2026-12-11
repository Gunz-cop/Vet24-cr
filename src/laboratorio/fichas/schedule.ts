import type { Branch, CalendarChange, Mode, Week } from "./model.ts";

export const clockTimeZone = "America/Costa_Rica";
const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: clockTimeZone, weekday: "short", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export const modeLabels = {
  always: "Atención 24/7 confirmada",
  extended: "Horario extendido",
  "on-call": "Urgencias bajo llamada",
  daytime: "Atención diurna",
  appointment: "Consulta con cita",
  incomplete: "Modalidad sin confirmar",
} as const satisfies Record<Mode | "incomplete", string>;
export type DisplayMode = keyof typeof modeLabels;

export const hoursLabels = {
  always: "Atención 24/7 confirmada",
  "on-call": "Atención bajo llamada",
  open: "Abierto según horario registrado",
  closed: "Cerrado según horario registrado",
  closure: "Cierre extraordinario",
  unknown: "Horario desconocido",
  pending: "Horario pendiente de confirmar",
  registered: "Consultar horario registrado",
} as const;

type FixedHours = "always" | "on-call" | "unknown" | "pending";
export type Schedule = { state: FixedHours } | { state: "registered"; week: Week };

type ModeFields = Pick<Branch, "availability" | "hours" | "attention">;

export function displayMode(branch: ModeFields): DisplayMode {
  const { availability, hours, attention } = branch;
  if (availability.state !== "confirmed") return "incomplete";
  // 24/7 exige el horario completo y que ninguna fuente niegue la presencia en sede a toda hora.
  if (availability.value.mode === "always" && (attention.inPerson24h.state === "not-offered" ||
    hours.state !== "confirmed" || !hours.value.every((day) => day === "24 horas"))) {
    return "incomplete";
  }
  return availability.value.mode;
}

export function displaySchedule(branch: ModeFields): Schedule {
  const mode = displayMode(branch);
  if (mode === "always" || mode === "on-call") return { state: mode };
  const { availability, hours } = branch;
  if (hours.state === "unknown") return { state: "unknown" };
  if (hours.state !== "confirmed" || (mode === "incomplete" &&
    "value" in availability && availability.value?.mode === "always")) return { state: "pending" };
  return { state: "registered", week: hours.value };
}

function interval(day: string) {
  const match = /^(\d{2}):(\d{2})\s*[–-]\s*(\d{2}):(\d{2})$/.exec(day);
  if (!match) return null;
  const [, h1, m1, h2, m2] = match.map(Number);
  if (h1 > 23 || m1 > 59 || h2 > 24 || m2 > 59 || (h2 === 24 && m2 !== 0)) return null;
  const start = h1 * 60 + m1;
  const end = h2 * 60 + m2;
  return start === end ? null : { start, end };
}

function localClock(at: Date) {
  const parts = Object.fromEntries(clock.formatToParts(at).map(({ type, value }) => [type, value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    day: weekdays.indexOf(parts.weekday),
    minute: 60 * Number(parts.hour) + Number(parts.minute),
  };
}

/** Compara una fecha AAAA-MM-DD con el día actual en Costa Rica. El último día cuenta como vigente. */
export function isPast(date: string, at: Date = new Date()) {
  return date < localClock(at).date;
}

type Calendar = Branch["calendar"];

/** Cambio que rige en una fecha. Un cierre confirmado prevalece; lo no confirmado impide afirmar el horario. */
function changeOn(calendar: Calendar, date: string): { confirmed: boolean; change: CalendarChange } | null {
  const active = calendar.flatMap((claim) => (claim.state === "confirmed" || claim.state === "unconfirmed") && claim.value &&
    claim.value.from <= date && date <= claim.value.to ? [{ confirmed: claim.state === "confirmed", change: claim.value }] : []);
  return active.find(({ confirmed, change }) => confirmed && change.kind === "closure") ??
    active.find(({ confirmed }) => !confirmed) ?? active[0] ?? null;
}

function dayHours({ confirmed, change }: NonNullable<ReturnType<typeof changeOn>>) {
  if (!confirmed) return "Por confirmar";
  return change.kind === "closure" ? "Cerrado" : change.hours ?? "Por confirmar";
}

export function registeredHoursState(
  week: Week, at: Date = new Date(), calendar: Calendar = [],
): "open" | "closed" | "closure" | "pending" {
  const { date, day, minute } = localClock(at);
  const yesterday = new Date(Date.parse(date) - 86_400_000).toISOString().slice(0, 10);
  const change = changeOn(calendar, date);
  // El cierre rige desde las 00:00, aunque la jornada anterior terminara de madrugada.
  if (change?.change.kind === "closure") return change.confirmed ? "closure" : "pending";
  const previousChange = changeOn(calendar, yesterday);
  const today = change ? dayHours(change) : week[day];
  const previous = interval(previousChange ? dayHours(previousChange) : week[(day + 6) % 7]);
  if (today === "24 horas" || (previous && previous.end < previous.start && minute < previous.end)) return "open";
  if (today === "Cerrado") return "closed";

  const current = interval(today);
  if (!current) return "pending";
  const { start, end } = current;
  return minute >= start && (end < start || minute < end) ? "open" : "closed";
}

const sameEveryDay = (hours: string): Week => [hours, hours, hours, hours, hours, hours, hours];

/** Estado en un momento dado, con los cambios del calendario aplicados sobre el horario registrado. */
export function scheduleState(schedule: Schedule, calendar: Calendar, at: Date = new Date()) {
  if (schedule.state === "registered") return registeredHoursState(schedule.week, at, calendar);
  if (!changeOn(calendar, localClock(at).date)) return schedule.state;
  const state = registeredHoursState(sameEveryDay(schedule.state === "always" ? "24 horas" : "Por confirmar"), at, calendar);
  // Un horario reducido en sede no dice si la guardia telefónica sigue activa.
  return schedule.state === "on-call" && state !== "closure" ? "pending" : state;
}

export function hoursState(branch: ModeFields & Pick<Branch, "calendar">, at: Date = new Date()) {
  return scheduleState(displaySchedule(branch), branch.calendar, at);
}
