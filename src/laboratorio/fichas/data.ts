import type { Availability, Branch, CalendarChange, Claim, Contact, ContactChannel, Profile, Source, Week } from "./model";

const latest: Source = { kind: "llamada", date: "2026-12-08" };
const notice: Source = { kind: "comunicado", date: "2026-12-06" };
const old: Source = { kind: "directorio", date: "2025-02-15" };
const site: Source = { kind: "sitio-web", date: "2026-12-05", acquired: "2026-12-07" };
const declared: Source = { kind: "organizacion", date: "2026-12-04", acquired: "2026-12-05" };
const maps: Source = { kind: "google-business", date: "2026-11-28", acquired: "2026-12-07" };
const facebook: Source = { kind: "facebook", date: "2026-12-03", acquired: "2026-12-07" };
const instagram: Source = { kind: "instagram", date: "2026-11-30", acquired: "2026-12-07" };
const report: Source = { kind: "reporte-usuario", date: "2026-12-02" };
const confirmed = <T>(value: T, source = latest): Claim<T> => ({ state: "confirmed", value, source });
const unconfirmed = <T>(value: T | null, source = notice): Claim<T> => ({ state: "unconfirmed", value, source });
const outdated = <T>(value: T): Claim<T> => ({ state: "outdated", value, source: old });
const unknown = { state: "unknown" } as const;
const notOffered = { state: "not-offered", source: latest } as const;

const everyDay = (hours: string): Week => [hours, hours, hours, hours, hours, hours, hours];
const weekday = (hours: string, saturday = "08:00–13:00"): Week =>
  [hours, hours, hours, hours, hours, saturday, "Cerrado"];
const place = (province: string, canton: string, address: string) =>
  ({ location: confirmed({ province, canton }), address: confirmed(address) });
const channel = (type: ContactChannel, claim: Claim<string>, name?: string): Contact =>
  ({ channel: type, claim, ...(name ? { name } : {}) });
const contact = (name: string, phone: string) => [
  channel("phone", confirmed(phone)),
  channel("email", confirmed(`${name}@vet24-demo.invalid`)),
];
const attention = (facts: Partial<Branch["attention"]> = {}): Branch["attention"] =>
  ({ effective: unknown, inPerson: unknown, inPerson24h: unknown, onCall: unknown, ...facts });
const inHours = attention({ inPerson: confirmed("Recibe pacientes en la sede durante el horario registrado.") });
// Lo que las plantillas no documentan se muestra como desconocido.
const undocumented = {
  district: unknown, coordinates: unknown, calendar: [], additionalServices: [],
} satisfies Partial<Branch>;

const hospital: Branch = {
  ...undocumented,
  id: "suc:hospital-cobalto/central",
  slug: "central",
  name: "Sede Central",
  ...place("San José", "San José", "Paseo de la Maqueta, edificio A (ubicación ficticia)"),
  availability: confirmed({ mode: "always", label: "Atención 24/7", detail: "Urgencias presenciales a cualquier hora, incluidos domingos." }),
  attention: attention({
    inPerson: confirmed("Recibe pacientes en la sede a cualquier hora."),
    inPerson24h: confirmed("Personal en la sede las 24 horas, los siete días."),
  }),
  hours: confirmed(everyDay("24 horas")),
  contacts: contact("cobalto", "Demo 01"),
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
  ...undocumented,
  id: "suc:veterinaria-lumen/oeste",
  slug: "oeste",
  name: "Sede Oeste",
  ...place("Alajuela", "Alajuela", "Avenida del Boceto, local B (ubicación ficticia)"),
  availability: confirmed({ mode: "extended", label: "Horario extendido", detail: "Atención hasta las 22:00 entre semana y hasta las 18:00 el sábado." }),
  attention: inHours,
  hours: confirmed(weekday("08:00–22:00", "09:00–18:00"), notice),
  contacts: contact("lumen", "Demo 02"),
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
  ...undocumented,
  id: "suc:guardia-orbita/norte",
  slug: "norte",
  name: "Sede Norte",
  ...place("Heredia", "Heredia", "Rotonda del Ensayo, edificio C (ubicación ficticia)"),
  availability: confirmed({ mode: "on-call", label: "Urgencias bajo llamada", detail: "La guardia nocturna debe confirmar que puede recibir al paciente antes del traslado." }),
  attention: { ...inHours, onCall: confirmed("Fuera del horario presencial, la guardia confirma por teléfono si puede recibir.") },
  hours: confirmed(weekday("09:00–17:00")),
  contacts: contact("orbita", "Demo 03"),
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

const change = (kind: CalendarChange["kind"], from: string, to: string, hours: string | null, detail: string): CalendarChange =>
  ({ kind, from, to, hours, detail });

// Los seis escenarios muestran los campos de LAB-05.2. Los teléfonos empiezan por 0, un prefijo sin
// asignar en Costa Rica, y los dominios terminan en .invalid: ningún canal puede contactar con nadie.
const prototypes: readonly Profile[] = [
  { id: "org:hospital-cobalto", slug: "hospital-cobalto", name: "Hospital Demo Cobalto", scenario: "Hospital 24/7",
    summary: "Urgencias presenciales y personal veterinario en sede durante la noche.",
    aliases: [confirmed("Cobalto Vet Demo", declared), confirmed("Hospital Cobalto 24 Demo", site)],
    contacts: [
      channel("website", confirmed("https://cobalto.vet24-demo.invalid", declared)),
      channel("facebook", confirmed("@cobalto.demo", site)),
      channel("instagram", confirmed("@cobalto.demo", site)),
    ],
    branches: [{
      ...hospital,
      district: confirmed("Catedral", declared),
      coordinates: confirmed({ lat: 9.9301, lng: -84.0777 }, declared),
      attention: {
        ...hospital.attention,
        effective: confirmed("Respondieron y recibían pacientes el domingo 6 de diciembre a las 22:10."),
        onCall: notOffered,
      },
      contacts: [
        channel("phone", confirmed("+506 0211-0001")),
        channel("whatsapp", confirmed("+506 0211-0002", site)),
        channel("email", confirmed("cobalto@vet24-demo.invalid")),
        channel("other", confirmed("Frecuencia de prueba 7", declared), "Radio de ambulancias"),
      ],
      services: { ...hospital.services, additional: confirmed("Consulta general y vacunación.") },
      additionalServices: [
        { service: "intensiveCare", claim: confirmed("Cuatro espacios con monitoreo continuo.") },
        { service: "imaging", claim: confirmed("Radiografía digital y ultrasonido.", site) },
        { service: "laboratory", claim: confirmed("Hemograma y química sanguínea en la sede.", site) },
        { service: "rehabilitation", claim: notOffered },
      ],
    }] },
  { id: "org:veterinaria-lumen", slug: "veterinaria-lumen", name: "Veterinaria Demo Lumen", scenario: "Horario extendido",
    summary: "Atención hasta tarde, con urgencias dentro del horario de la sede.",
    aliases: [confirmed("Lumen Mascotas Demo", site)],
    contacts: [
      channel("website", confirmed("https://lumen.vet24-demo.invalid", site)),
      channel("instagram", unconfirmed("@lumen.demo", instagram)),
    ],
    branches: [{
      ...extended,
      district: confirmed("San Antonio", site),
      coordinates: unconfirmed({ lat: 10.0163, lng: -84.2212 }, maps),
      attention: { ...extended.attention, effective: confirmed("Contestaron a las 21:30 de un martes, dentro del horario registrado.") },
      calendar: [
        confirmed(change("special-hours", "2026-12-24", "2026-12-24", "09:00–13:00", "Jornada reducida por Nochebuena."), notice),
        confirmed(change("closure", "2026-12-25", "2026-12-25", null, "Cierre por Navidad."), notice),
        confirmed(change("special-hours", "2026-12-31", "2026-12-31", "09:00–13:00", "Jornada reducida por fin de año."), notice),
      ],
      contacts: [
        channel("phone", confirmed("+506 0212-0001")),
        channel("whatsapp", unconfirmed("+506 0212-0002", maps)),
        channel("email", confirmed("lumen@vet24-demo.invalid")),
      ],
      additionalServices: [
        { service: "imaging", claim: confirmed("Ecografía con cita previa.", site) },
        { service: "dentistry", claim: unconfirmed("Limpieza dental.", instagram) },
        { service: "laboratory", claim: notOffered },
      ],
    }] },
  { id: "org:guardia-orbita", slug: "guardia-orbita", name: "Guardia Demo Órbita", scenario: "Atención bajo llamada",
    summary: "Guardia fuera del horario presencial, sujeta a confirmación antes del traslado.",
    aliases: [],
    contacts: [channel("facebook", confirmed("@orbita.demo", declared))],
    branches: [{
      ...onCall,
      district: confirmed("Mercedes", declared),
      attention: { ...onCall.attention, effective: unconfirmed("Una persona indicó que nadie respondió a las 2:00.", report) },
      contacts: [
        channel("phone", confirmed("+506 0203-0001")),
        channel("email", confirmed("orbita@vet24-demo.invalid")),
      ],
    }] },
  { id: "org:red-prisma", slug: "red-prisma", name: "Red Veterinaria Demo Prisma", scenario: "Múltiples sucursales",
    summary: "Dos sucursales con diferentes horarios, contactos y servicios.",
    aliases: [confirmed("Prisma Vet Demo", declared), unconfirmed("Clínicas Prisma Demo", facebook)],
    contacts: [
      channel("website", confirmed("https://prisma.vet24-demo.invalid", declared)),
      channel("facebook", unconfirmed("@prisma.demo", facebook)),
    ],
    branches: [
      { ...extended, id: "suc:red-prisma/este", slug: "este", name: "Sede Este",
        ...place("Cartago", "Cartago", "Plaza del Modelo, local D (ubicación ficticia)"),
        district: confirmed("Oriental", declared),
        coordinates: confirmed({ lat: 9.8644, lng: -83.9194 }, declared),
        availability: confirmed({ mode: "daytime", label: "Atención diurna", detail: "Lunes a sábado. Las urgencias se reciben durante el horario presencial." }),
        hours: confirmed(weekday("08:00–17:00")),
        calendar: [
          confirmed(change("temporary-exception", "2026-12-14", "2026-12-19", "08:00–12:00", "Media jornada por mantenimiento de la sede."), notice),
          unconfirmed(change("closure", "2026-12-28", "2026-12-29", null, "Una publicación anuncia un cierre por inventario."), facebook),
        ],
        contacts: [
          channel("phone", confirmed("+506 0214-0001")),
          channel("email", confirmed("prisma-este@vet24-demo.invalid")),
        ] },
      { ...hospital, id: "suc:red-prisma/sur", slug: "sur", name: "Sede Sur",
        ...place("San José", "Desamparados", "Galería del Modelo, local E (ubicación ficticia)"),
        district: confirmed("San Miguel", declared),
        contacts: [
          channel("phone", confirmed("+506 0214-0002")),
          channel("whatsapp", confirmed("+506 0214-0003", declared)),
          channel("email", confirmed("prisma-sur@vet24-demo.invalid")),
        ],
        services: { ...hospital.services, additional: confirmed("Consulta general y vacunación.") },
        additionalServices: [
          { service: "imaging", claim: confirmed("Radiografía digital.", declared) },
          { service: "laboratory", claim: confirmed("Muestras procesadas en la sede.", declared) },
          { service: "intensiveCare", claim: unconfirmed<string>(null, facebook) },
        ] },
    ] },
  { id: "org:consulta-nube", slug: "consulta-nube", name: "Consulta Demo Nube", scenario: "Verificación parcial",
    summary: "Ubicación y horario documentados. La atención de emergencias sigue pendiente.",
    aliases: [],
    contacts: [channel("website", unconfirmed("https://nube.vet24-demo.invalid", maps))],
    branches: [{
      ...undocumented,
      id: "suc:consulta-nube/pacifico",
      slug: "pacifico", name: "Sede Pacífico",
      ...place("Puntarenas", "Puntarenas", "Andén de Muestra, local F (ubicación ficticia)"),
      coordinates: unconfirmed({ lat: 9.9763, lng: -84.8384 }, maps),
      availability: confirmed({ mode: "appointment", label: "Consulta con cita", detail: "La disponibilidad para urgencias está pendiente de confirmación." }),
      attention: attention({ inPerson: confirmed("Recibe en la sede solo con cita previa."), inPerson24h: notOffered }),
      hours: confirmed(weekday("10:00–16:00"), notice),
      contacts: [channel("whatsapp", notOffered)],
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
  { id: "org:clinica-faro", slug: "clinica-faro", name: "Clínica Demo Faro", scenario: "Pendiente de revisión",
    summary: "La ficha conserva referencias históricas. La disponibilidad actual es desconocida.",
    aliases: [outdated("Faro Animal Demo")],
    contacts: [channel("facebook", unconfirmed("@faro.demo", facebook))],
    branches: [{
      ...undocumented,
      id: "suc:clinica-faro/caribe",
      slug: "caribe", name: "Sede Caribe",
      location: outdated({ province: "Limón", canton: "Limón" }),
      address: outdated("Paseo del Plano, local G (ubicación ficticia)"),
      availability: outdated({ mode: "extended", label: "Horario extendido", detail: "Figura en una anotación histórica de la sede." }),
      attention: attention({ inPerson: outdated("La ficha anterior mencionaba recepción en la sede.") }),
      hours: outdated(weekday("08:00–20:00")),
      contacts: [channel("email", outdated("faro@vet24-demo.invalid"))],
      services: {
        emergency: outdated("La ficha anterior mencionaba urgencias diurnas."),
        nightStaff: unknown,
        hospitalization: unconfirmed<string>(null),
        surgery: outdated("La ficha anterior listaba cirugía programada."),
        exotic: unknown,
        additional: unknown,
      },
      additionalServices: [{ service: "preventive", claim: outdated("La ficha anterior listaba vacunación.") }],
      lastVerified: null,
    }] },
];

/** Días de vigencia por familia. Son los plazos de la política experimental de LAB-06.0. */
export const validityDays = { identity: 730, location: 365, contact: 180, hours: 90, attention: 45, service: 180 } as const;

// Un dato sin confirmar o desconocido no tiene plazo de vigencia: nadie lo ha confirmado todavía.
function dated<T>(claim: Claim<T>, days: number): Claim<T> {
  if (claim.state === "unknown" || claim.state === "unconfirmed") return claim;
  const validUntil = new Date(Date.parse(claim.source.date) + days * 86_400_000).toISOString().slice(0, 10);
  return { ...claim, source: { ...claim.source, validUntil } };
}

function withValidity(profile: Profile): Profile {
  const days = validityDays;
  const contacts = (list: readonly Contact[]) => list.map((item) => ({ ...item, claim: dated(item.claim, days.contact) }));
  const branch = (item: Branch): Branch => {
    const { attention, services } = item;
    return {
      ...item,
      location: dated(item.location, days.location),
      district: dated(item.district, days.location),
      address: dated(item.address, days.location),
      coordinates: dated(item.coordinates, days.location),
      availability: dated(item.availability, days.attention),
      attention: {
        effective: dated(attention.effective, days.attention),
        inPerson: dated(attention.inPerson, days.attention),
        inPerson24h: dated(attention.inPerson24h, days.attention),
        onCall: dated(attention.onCall, days.attention),
      },
      hours: dated(item.hours, days.hours),
      // Un cambio con fechas caduca cuando termina, no por antigüedad.
      calendar: item.calendar.map((claim) => claim.state === "confirmed"
        ? { ...claim, source: { ...claim.source, validUntil: claim.value.to } } : claim),
      contacts: contacts(item.contacts),
      services: {
        emergency: dated(services.emergency, days.attention),
        nightStaff: dated(services.nightStaff, days.attention),
        hospitalization: dated(services.hospitalization, days.service),
        surgery: dated(services.surgery, days.service),
        exotic: dated(services.exotic, days.service),
        additional: dated(services.additional, days.service),
      },
      additionalServices: item.additionalServices.map((entry) => ({ ...entry, claim: dated(entry.claim, days.service) })),
    };
  };
  const [first, ...others] = profile.branches;
  return {
    ...profile,
    aliases: profile.aliases.map((claim) => dated(claim, days.identity)),
    contacts: contacts(profile.contacts),
    branches: [branch(first), ...others.map(branch)],
  };
}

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
    attention: attention(),
    hours: unconfirmed<Week>(null),
    contacts: [],
    services: { emergency: unknown, nightStaff: unknown, hospitalization: unknown, surgery: unknown, exotic: unknown, additional: unknown },
    lastVerified: null,
  },
  unknownHours: {
    ...extended,
    availability: unknown,
    attention: attention(),
    hours: unknown,
    contacts: [],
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
      id: `suc:${slug}/${branchSlug}`,
      slug: branchSlug,
      name: branchName,
      ...place(province, canton, `Complejo de Ensayo, módulo ${branchName} (ubicación ficticia)`),
      contacts: template.contacts.length ? contact(`${slug}-${branchSlug}`, `Demo ${slug}/${branchSlug}`) : [],
      services: {
        ...template.services,
        ...(exotic ? { exotic: confirmed("Consulta de aves y pequeños mamíferos con cita previa.") } : {}),
      },
    };
  };
  const primary = makeBranch(first);
  return {
    id: `org:${slug}`,
    slug,
    name,
    aliases: [],
    contacts: [],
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

export const prototypeProfiles = prototypes.map(withValidity);
export const profiles: readonly Profile[] = [...prototypeProfiles, ...expanded.map(withValidity)];
