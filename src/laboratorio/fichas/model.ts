// Contrato de presentación (LAB-05.0, ampliado en LAB-05.2). La organización y cada sucursal guardan
// sus propios datos, y cada campo conserva su estado, su procedencia y su vigencia por separado.

/** Los nueve tipos de fuente de LAB-06.0. Todas las fuentes de esta demostración son ficticias. */
export const sourceLabels = {
  "sitio-web": "Sitio web ficticio",
  directorio: "Directorio ficticio",
  "google-business": "Perfil ficticio de Google Business",
  facebook: "Página ficticia de Facebook",
  instagram: "Perfil ficticio de Instagram",
  comunicado: "Aviso ficticio de la sucursal",
  llamada: "Simulación de llamada",
  organizacion: "Declaración ficticia de la organización",
  "reporte-usuario": "Reporte ficticio de una persona usuaria",
} as const;
export type SourceKind = keyof typeof sourceLabels;

export interface Source {
  kind: SourceKind;
  /** Fecha a la que se refiere la información. */
  date: string;
  /** Fecha en que se obtuvo el documento, si consta. */
  acquired?: string;
  /** Último día del plazo de vigencia. Sin valor, el plazo no está definido. */
  validUntil?: string;
  /** Identificador de la observación que respalda el dato en el motor de adquisición. */
  reference?: string;
}

// Un valor negativo requiere una declaración explícita. La falta de evidencia conserva su estado.
export type Claim<T> =
  | { state: "confirmed"; value: T; source: Source }
  | { state: "not-offered"; source: Source }
  | { state: "unconfirmed"; value: T | null; source: Source }
  | { state: "unknown" }
  | { state: "outdated"; value: T; source: Source };

export type Location = { province: string; canton: string };
export type Coordinates = { lat: number; lng: number };

export const contactLabels = {
  phone: "Teléfono",
  whatsapp: "WhatsApp",
  email: "Correo electrónico",
  website: "Sitio web",
  facebook: "Facebook",
  instagram: "Instagram",
  other: "Otro canal oficial",
} as const;
export type ContactChannel = keyof typeof contactLabels;
/** Un canal sin entrada es desconocido. Los valores se muestran como texto, nunca como enlace. */
export interface Contact { channel: ContactChannel; name?: string; claim: Claim<string> }

/** Horario semanal registrado, de lunes a domingo. No implica la modalidad ni la disponibilidad. */
export type Week = readonly [string, string, string, string, string, string, string];
/** Modalidad con la que la sucursal declara atender. */
export type Mode = "always" | "extended" | "on-call" | "daytime" | "appointment";
export type Availability = { mode: Mode; label: string; detail: string };

export const calendarLabels = {
  "special-hours": "Horario especial",
  "temporary-exception": "Excepción temporal",
  closure: "Cierre extraordinario",
} as const;
/** Cambio con fechas que no sustituye el horario semanal. `hours: null` significa horario sin precisar. */
export interface CalendarChange {
  kind: keyof typeof calendarLabels;
  from: string;
  to: string;
  hours: string | null;
  detail: string;
}

/** Hechos independientes del horario y de la modalidad. Ninguno se deduce de otro. */
export const attentionLabels = {
  effective: { label: "Disponibilidad efectiva", detail: "Qué ocurrió al comprobar si la sucursal atendía." },
  inPerson: { label: "Atención presencial", detail: "Cuándo hay personal que recibe pacientes en la sede." },
  inPerson24h: { label: "Presencial 24/7", detail: "Si se recibe en la sede a cualquier hora, todos los días." },
  onCall: { label: "Atención bajo llamada", detail: "Si hay que llamar antes para que alguien atienda." },
} as const;
export type Attention = keyof typeof attentionLabels;

export const serviceLabels = {
  emergency: "Atención de emergencias",
  nightStaff: "Personal veterinario nocturno",
  hospitalization: "Hospitalización",
  surgery: "Cirugía",
  exotic: "Atención de animales exóticos",
  additional: "Servicios adicionales",
} as const;
export type Service = keyof typeof serviceLabels;

export const additionalServiceLabels = {
  intensiveCare: "Cuidados intensivos",
  imaging: "Diagnóstico por imágenes",
  laboratory: "Laboratorio clínico",
  dentistry: "Odontología",
  rehabilitation: "Rehabilitación",
  preventive: "Medicina preventiva",
} as const;
export type AdditionalServiceKey = keyof typeof additionalServiceLabels;
/** Un servicio sin entrada es desconocido. */
export interface AdditionalService { service: AdditionalServiceKey; claim: Claim<string> }

export interface Branch {
  /** Identificador estable: no cambia aunque cambien el nombre, la dirección web o la ubicación. */
  id: string;
  slug: string;
  name: string;
  location: Claim<Location>;
  district: Claim<string>;
  address: Claim<string>;
  coordinates: Claim<Coordinates>;
  availability: Claim<Availability>;
  attention: Record<Attention, Claim<string>>;
  hours: Claim<Week>;
  calendar: readonly Claim<CalendarChange>[];
  contacts: readonly Contact[];
  services: Record<Service, Claim<string>>;
  additionalServices: readonly AdditionalService[];
  lastVerified: string | null;
}

export interface Profile {
  /** Identificador estable de la organización. */
  id: string;
  slug: string;
  name: string;
  /** Nombres comerciales alternativos. */
  aliases: readonly Claim<string>[];
  /** Canales comunes a toda la organización. Los de cada sede están en su sucursal. */
  contacts: readonly Contact[];
  scenario: string;
  summary: string;
  branches: readonly [Branch, ...Branch[]];
}

export const statuses = {
  confirmed: { label: "Confirmado", detail: "Consta en una fuente simulada vigente." },
  unconfirmed: { label: "No confirmado", detail: "Hay una referencia que requiere validación." },
  "not-offered": { label: "No ofrecido", detail: "La fuente indica expresamente que el servicio no se ofrece." },
  unknown: { label: "Desconocido", detail: "No hay información disponible sobre este campo." },
  outdated: { label: "Desactualizado", detail: "La referencia histórica requiere una nueva verificación." },
} as const;

export const directoryPath = "/experimental/";
export const demoPath = "/experimental/fichas/";

export function profilePath(profile: Profile, branch = profile.branches[0]) {
  const suffix = branch.slug === profile.branches[0].slug ? "" : `${branch.slug}/`;
  return `${demoPath}${profile.slug}/${suffix}`;
}

export function formatDate(date: string) {
  return new Intl.DateTimeFormat("es-CR", {
    day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  }).format(new Date(date));
}

export function formatRange(from: string, to: string) {
  if (from === to) return formatDate(from);
  return new Intl.DateTimeFormat("es-CR", {
    day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  }).formatRange(new Date(from), new Date(to));
}

/** Valor registrado de un campo, o `null` si no hay ninguno. */
export function claimValue<T>(claim: Claim<T>): T | null {
  return "value" in claim ? claim.value : null;
}

export function formatCoordinates({ lat, lng }: Coordinates) {
  return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
}

export function serviceText(claim: Claim<string>) {
  if (claim.state === "outdated") return `Registro anterior: ${claim.value}`;
  if (claim.state === "unconfirmed" && claim.value) return `Por verificar: ${claim.value}`;
  if (claim.state === "confirmed") return claim.value;
  return statuses[claim.state].detail;
}
