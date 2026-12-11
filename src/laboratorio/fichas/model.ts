export type Source = { kind: "Simulación de llamada" | "Directorio ficticio" | "Aviso ficticio de la sucursal"; date: string };

// Un valor negativo requiere una declaración explícita. La falta de evidencia conserva su estado.
export type Claim<T> =
  | { state: "confirmed"; value: T; source: Source }
  | { state: "not-offered"; source: Source }
  | { state: "unconfirmed"; value: T | null; source: Source }
  | { state: "unknown" }
  | { state: "outdated"; value: T; source: Source };

export type Week = readonly [string, string, string, string, string, string, string];
export type Location = { province: string; canton: string; address: string };
export type Contact = { channel: "Línea de atención" | "Correo"; display: string };
export type Mode = "always" | "extended" | "on-call" | "daytime" | "appointment";
export type Availability = { mode: Mode; label: string; detail: string };

export const serviceLabels = {
  emergency: "Atención de emergencias",
  nightStaff: "Personal veterinario nocturno",
  hospitalization: "Hospitalización",
  surgery: "Cirugía",
  exotic: "Atención de animales exóticos",
  additional: "Servicios adicionales",
} as const;

export type Service = keyof typeof serviceLabels;

export interface Branch {
  slug: string;
  name: string;
  location: Claim<Location>;
  availability: Claim<Availability>;
  hours: Claim<Week>;
  contacts: Claim<readonly Contact[]>;
  services: Record<Service, Claim<string>>;
  lastVerified: string | null;
}

export interface Profile {
  slug: string;
  name: string;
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

export function serviceText(claim: Claim<string>) {
  if (claim.state === "outdated") return `Registro anterior: ${claim.value}`;
  if (claim.state === "unconfirmed" && claim.value) return `Por verificar: ${claim.value}`;
  if (claim.state === "confirmed") return claim.value;
  return statuses[claim.state].detail;
}
