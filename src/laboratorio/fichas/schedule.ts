import type { Branch, Mode, Week } from "./model.ts";

export const clockTimeZone = "America/Costa_Rica";
const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: clockTimeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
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
  unknown: "Horario desconocido",
  pending: "Horario pendiente de confirmar",
  registered: "Consultar horario registrado",
} as const;

type FixedHours = "always" | "on-call" | "unknown" | "pending";
type Schedule = { state: FixedHours } | { state: "registered"; week: Week };

export function displayMode(branch: Pick<Branch, "availability" | "hours">): DisplayMode {
  const { availability, hours } = branch;
  if (availability.state !== "confirmed") return "incomplete";
  if (availability.value.mode === "always" &&
    (hours.state !== "confirmed" || !hours.value.every((day) => day === "24 horas"))) {
    return "incomplete";
  }
  return availability.value.mode;
}

export function displaySchedule(branch: Pick<Branch, "availability" | "hours">): Schedule {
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

export function registeredHoursState(week: Week, at: Date = new Date()): "open" | "closed" | "pending" {
  const parts = clock.formatToParts(at);
  const day = weekdays.indexOf(parts.find((part) => part.type === "weekday")?.value ?? "");
  const minute = 60 * Number(parts.find((part) => part.type === "hour")?.value) +
    Number(parts.find((part) => part.type === "minute")?.value);
  const today = week[day];
  const previous = interval(week[(day + 6) % 7]);
  if (today === "24 horas" || (previous && previous.end < previous.start && minute < previous.end)) return "open";
  if (today === "Cerrado") return "closed";

  const current = interval(today);
  if (!current) return "pending";
  const { start, end } = current;
  return minute >= start && (end < start || minute < end) ? "open" : "closed";
}

export function hoursState(branch: Pick<Branch, "availability" | "hours">, at: Date = new Date()) {
  const schedule = displaySchedule(branch);
  return schedule.state === "registered" ? registeredHoursState(schedule.week, at) : schedule.state;
}
