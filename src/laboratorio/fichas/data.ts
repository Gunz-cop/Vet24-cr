import type { Availability, Branch, Claim, Location, Profile, Source, Week } from "./model";

const latest: Source = { kind: "Simulación de llamada", date: "2026-12-08" };
const notice: Source = { kind: "Aviso ficticio de la sucursal", date: "2026-12-06" };
const old: Source = { kind: "Directorio ficticio", date: "2025-02-15" };
const confirmed = <T>(value: T, source = latest): Claim<T> => ({ state: "confirmed", value, source });
const unconfirmed = <T>(value: T | null): Claim<T> => ({ state: "unconfirmed", value, source: notice });
const outdated = <T>(value: T): Claim<T> => ({ state: "outdated", value, source: old });
const unknown = { state: "unknown" } as const;
const notOffered = { state: "not-offered", source: latest } as const;

const everyDay = (hours: string): Week => [hours, hours, hours, hours, hours, hours, hours];
const weekday = (hours: string, saturday = "08:00–13:00"): Week =>
  [hours, hours, hours, hours, hours, saturday, "Cerrado"];
const location = (province: string, canton: string, address: string) =>
  confirmed<Location>({ province, canton, address });
const contact = (name: string, code: string) => confirmed([
  { channel: "Línea de atención", display: `Demo ${code}` },
  { channel: "Correo", display: `${name}@vet24-demo.invalid` },
] as const);

const hospital: Branch = {
  slug: "central",
  name: "Sede Central",
  location: location("San José", "San José", "Paseo de la Maqueta, edificio A (ubicación ficticia)"),
  availability: confirmed({ mode: "always", label: "Atención 24/7", detail: "Urgencias presenciales a cualquier hora, incluidos domingos." }),
  hours: confirmed(everyDay("24 horas")),
  contacts: contact("cobalto", "01"),
  services: {
    emergency: confirmed("Urgencias presenciales las 24 horas."),
    nightStaff: confirmed("Personal veterinario en sede toda la noche."),
    hospitalization: confirmed("Internamiento con vigilancia continua."),
    surgery: confirmed("Cirugía general y de urgencias."),
    exotic: notOffered,
    additional: confirmed("Radiografía y laboratorio."),
  },
  lastVerified: latest.date,
};

const extended: Branch = {
  slug: "oeste",
  name: "Sede Oeste",
  location: location("Alajuela", "Alajuela", "Avenida del Boceto, local B (ubicación ficticia)"),
  availability: confirmed({ mode: "extended", label: "Horario extendido", detail: "Atención hasta las 22:00 entre semana y hasta las 18:00 el sábado." }),
  hours: confirmed(weekday("08:00–22:00", "09:00–18:00"), notice),
  contacts: contact("lumen", "02"),
  services: {
    emergency: confirmed("Atiende urgencias dentro del horario de la sede."),
    nightStaff: notOffered,
    hospitalization: notOffered,
    surgery: confirmed("Cirugía programada."),
    exotic: unknown,
    additional: confirmed("Vacunación y ecografía."),
  },
  lastVerified: latest.date,
};

const onCall: Branch = {
  slug: "norte",
  name: "Sede Norte",
  location: location("Heredia", "Heredia", "Rotonda del Ensayo, edificio C (ubicación ficticia)"),
  availability: confirmed({ mode: "on-call", label: "Urgencias bajo llamada", detail: "La guardia nocturna debe confirmar que puede recibir al paciente antes del traslado." }),
  hours: confirmed(weekday("09:00–17:00")),
  contacts: contact("orbita", "03"),
  services: {
    emergency: confirmed("Fuera del horario presencial, la guardia atiende bajo llamada."),
    nightStaff: notOffered,
    hospitalization: unknown,
    surgery: notOffered,
    exotic: unconfirmed("Referencia a consultas de aves."),
    additional: confirmed("Consulta general y seguimiento."),
  },
  lastVerified: latest.date,
};

export const prototypeProfiles: readonly Profile[] = [
  { slug: "hospital-cobalto", name: "Hospital Demo Cobalto", scenario: "Hospital 24/7",
    summary: "Urgencias presenciales y personal veterinario en sede durante la noche.",
    branches: [hospital] },
  { slug: "veterinaria-lumen", name: "Veterinaria Demo Lumen", scenario: "Horario extendido",
    summary: "Atención hasta tarde, con urgencias dentro del horario de la sede.",
    branches: [extended] },
  { slug: "guardia-orbita", name: "Guardia Demo Órbita", scenario: "Atención bajo llamada",
    summary: "Guardia fuera del horario presencial, sujeta a confirmación antes del traslado.",
    branches: [onCall] },
  { slug: "red-prisma", name: "Red Veterinaria Demo Prisma", scenario: "Múltiples sucursales",
    summary: "Dos sucursales con diferentes horarios, contactos y servicios.",
    branches: [
      { ...extended, slug: "este", name: "Sede Este",
        location: location("Cartago", "Cartago", "Plaza del Modelo, local D (ubicación ficticia)"),
        availability: confirmed({ mode: "daytime", label: "Atención diurna", detail: "Lunes a sábado. Las urgencias se reciben durante el horario presencial." }),
        hours: confirmed(weekday("08:00–17:00")), contacts: contact("prisma-este", "04") },
      { ...hospital, slug: "sur", name: "Sede Sur",
        location: location("San José", "Desamparados", "Galería del Modelo, local E (ubicación ficticia)"),
        contacts: contact("prisma-sur", "05") },
    ] },
  { slug: "consulta-nube", name: "Consulta Demo Nube", scenario: "Verificación parcial",
    summary: "Ubicación y horario documentados. La atención de emergencias sigue pendiente.",
    branches: [{
      slug: "pacifico", name: "Sede Pacífico",
      location: location("Puntarenas", "Puntarenas", "Andén de Muestra, local F (ubicación ficticia)"),
      availability: confirmed({ mode: "appointment", label: "Consulta con cita", detail: "La disponibilidad para urgencias está pendiente de confirmación." }),
      hours: confirmed(weekday("10:00–16:00"), notice),
      contacts: unknown,
      services: {
        emergency: unconfirmed<string>(null),
        nightStaff: unknown,
        hospitalization: unknown,
        surgery: notOffered,
        exotic: unknown,
        additional: confirmed("Medicina preventiva.", notice),
      },
      lastVerified: latest.date,
    }] },
  { slug: "clinica-faro", name: "Clínica Demo Faro", scenario: "Pendiente de revisión",
    summary: "La ficha conserva referencias históricas. La disponibilidad actual es desconocida.",
    branches: [{
      slug: "caribe", name: "Sede Caribe",
      location: outdated({ province: "Limón", canton: "Limón", address: "Paseo del Plano, local G (ubicación ficticia)" }),
      availability: outdated({ mode: "extended", label: "Horario extendido", detail: "Figura en una anotación histórica de la sede." }),
      hours: outdated(weekday("08:00–20:00")),
      contacts: outdated([{ channel: "Correo", display: "faro@vet24-demo.invalid" }]),
      services: {
        emergency: outdated("La ficha anterior mencionaba urgencias diurnas."),
        nightStaff: unknown,
        hospitalization: unconfirmed<string>(null),
        surgery: outdated("La ficha anterior listaba cirugía programada."),
        exotic: unknown,
        additional: unknown,
      },
      lastVerified: null,
    }] },
];

const patterns = {
  hospital,
  extended,
  onCall,
  daytime: {
    ...extended,
    availability: confirmed<Availability>({ mode: "daytime", label: "Atención diurna", detail: "Urgencias dentro del horario registrado, sujetas a capacidad de la sede." }),
    hours: confirmed(weekday("08:00–17:00")),
  },
  incomplete: {
    ...extended,
    availability: unconfirmed<Availability>(null),
    hours: unconfirmed<Week>(null),
    contacts: unknown,
    services: { emergency: unknown, nightStaff: unknown, hospitalization: unknown, surgery: unknown, exotic: unknown, additional: unknown },
    lastVerified: null,
  },
  unknownHours: {
    ...extended,
    availability: unknown,
    hours: unknown,
    contacts: unknown,
    services: { emergency: unknown, nightStaff: unknown, hospitalization: unknown, surgery: unknown, exotic: unknown, additional: unknown },
    lastVerified: null,
  },
} satisfies Record<string, Branch>;

type Seed = readonly [slug: string, name: string, province: string, canton: string, pattern: keyof typeof patterns, exotic?: true];

function organization(slug: string, name: string, [first, ...others]: readonly [Seed, ...Seed[]]): Profile {
  const makeBranch = ([branchSlug, branchName, province, canton, pattern, exotic]: Seed): Branch => {
    const template = patterns[pattern];
    return {
      ...template,
      slug: branchSlug,
      name: branchName,
      location: location(province, canton, `Complejo de Ensayo, módulo ${branchName} (ubicación ficticia)`),
      contacts: template.contacts.state === "confirmed" ? contact(`${slug}-${branchSlug}`, `${slug}/${branchSlug}`) : template.contacts,
      services: {
        ...template.services,
        ...(exotic ? { exotic: confirmed("Consulta de aves y pequeños mamíferos con cita previa.") } : {}),
      },
    };
  };
  const primary = makeBranch(first);
  return {
    slug,
    name,
    scenario: others.length ? "Múltiples sucursales" :
      primary.availability.state === "confirmed" ? primary.availability.value.label : "Información incompleta",
    summary: name,
    branches: [primary, ...others.map(makeBranch)],
  };
}

const expanded = [
  organization("hospital-albor", "Hospital Demo Albor", [
    ["bosque", "Bosque", "San José", "Escazú", "hospital", true],
    ["cordillera", "Cordillera", "Cartago", "La Unión", "extended"],
  ]),
  organization("red-vet-cometa", "Red Veterinaria Demo Cometa", [
    ["llanura", "Llanura", "Alajuela", "San Carlos", "hospital"],
    ["estacion", "Estación", "Heredia", "Belén", "onCall", true],
  ]),
  organization("veterinaria-opalo", "Veterinaria Demo Ópalo", [
    ["mirador", "Mirador", "Guanacaste", "Liberia", "extended", true],
    ["playa", "Playa", "Puntarenas", "Garabito", "daytime"],
  ]),
  organization("hospital-solsticio", "Hospital Demo Solsticio", [
    ["sabana", "Sabana", "Guanacaste", "Santa Cruz", "hospital"],
    ["humedal", "Humedal", "Limón", "Pococí", "daytime", true],
  ]),
  organization("clinica-helio", "Clínica Demo Helio", [
    ["oeste", "Oeste", "San José", "Santa Ana", "daytime", true],
    ["norte", "Norte", "Alajuela", "Atenas", "extended"],
  ]),
  organization("red-vega", "Red Veterinaria Demo Vega", [
    ["muelle", "Muelle", "Puntarenas", "Puntarenas", "hospital", true],
    ["bahia", "Bahía", "Limón", "Limón", "onCall"],
  ]),
  organization("guardia-centella", "Guardia Demo Centella", [
    ["sendero", "Sendero", "Cartago", "Turrialba", "onCall"],
    ["puente", "Puente", "Heredia", "Santo Domingo", "extended", true],
  ]),
  organization("veterinaria-ventisca", "Veterinaria Demo Ventisca", [
    ["meseta", "Meseta", "Heredia", "Barva", "incomplete"],
    ["cumbre", "Cumbre", "Cartago", "Oreamuno", "unknownHours"],
  ]),
  organization("consulta-jade", "Consulta Demo Jade", [
    ["brisa", "Brisa", "Guanacaste", "Nicoya", "daytime", true],
  ]),
  organization("clinica-eclipse", "Clínica Demo Eclipse", [
    ["puerto", "Puerto", "Limón", "Siquirres", "extended"],
  ]),
  organization("hospital-nexo", "Hospital Demo Nexo", [
    ["central", "Central", "Alajuela", "Alajuela", "hospital", true],
  ]),
  organization("guardia-ambar", "Guardia Demo Ámbar", [
    ["estero", "Estero", "Puntarenas", "Osa", "onCall"],
  ]),
  organization("consulta-pulsar", "Consulta Demo Púlsar", [
    ["valle", "Valle", "San José", "Pérez Zeledón", "incomplete"],
  ]),
  organization("clinica-cenit", "Clínica Demo Cenit", [
    ["viento", "Viento", "Guanacaste", "Tilarán", "daytime"],
  ]),
  organization("veterinaria-trazo", "Veterinaria Demo Trazo", [
    ["rio", "Río", "Limón", "Matina", "unknownHours"],
  ]),
];

export const profiles: readonly Profile[] = [...prototypeProfiles, ...expanded];
