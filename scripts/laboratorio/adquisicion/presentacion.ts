// Adaptador al contrato de presentación de LAB-05.0/05.1 (Profile y Claim).
// Proyecta en memoria las propuestas aceptadas sobre una copia de las fichas. No escribe nada.
// Lo que el contrato no puede mostrar se declara como carencia (entrada para LAB-05.2).
import type { Availability, Branch, Claim, Contact, Profile, Service, Source, Week } from "../../../src/laboratorio/fichas/model.ts";
import { modeLabels } from "../../../src/laboratorio/fichas/schedule.ts";
import type { Campo, EstadoFicha, Modalidad, Propuesta, TipoFuente, Valor } from "./contratos.ts";
import type { ResultadoRevision } from "./revision.ts";
import { porTexto } from "./texto.ts";

/** El contrato admite tres tipos de fuente: la correspondencia pierde detalle a propósito. */
export const tipoFuentePresentacion: Record<TipoFuente, Source["kind"]> = {
  llamada: "Simulación de llamada",
  "sitio-web": "Aviso ficticio de la sucursal",
  comunicado: "Aviso ficticio de la sucursal",
  organizacion: "Aviso ficticio de la sucursal",
  directorio: "Directorio ficticio",
  "google-business": "Directorio ficticio",
  facebook: "Directorio ficticio",
  instagram: "Directorio ficticio",
  "reporte-usuario": "Directorio ficticio",
};

/** Campos del motor sin lugar en el contrato actual. */
export const carenciasContrato: Readonly<Partial<Record<Campo, string>>> = {
  "contacto.whatsapp": "El contrato solo prevé «Línea de atención» y «Correo» (F4 L1).",
  "contacto.web": "Branch no tiene enlaces web (F4 L3).",
  "contacto.facebook": "Branch no tiene redes sociales (F4 L3).",
  "contacto.instagram": "Branch no tiene redes sociales (F4 L3).",
  "contacto.otro": "Sin canal genérico en el contrato.",
  "ubicacion.distrito": "Location no tiene distrito.",
  "ubicacion.coordenadas": "Location no tiene coordenadas.",
  "operacion.horarioEspecial": "Week no admite fechas especiales.",
  "operacion.excepcion": "No hay excepciones temporales en el contrato.",
  "operacion.atencion24h": "Se expresa solo mediante availability.mode.",
  "operacion.bajoLlamada": "Se expresa solo mediante availability.mode.",
  "operacion.horarioExtendido": "Se expresa solo mediante availability.mode.",
  "servicio.cuidadosIntensivos": "Sin clave propia; se resume en «Servicios adicionales».",
  "servicio.imagenes": "Sin clave propia; se resume en «Servicios adicionales».",
  "servicio.laboratorio": "Sin clave propia; se resume en «Servicios adicionales».",
  "organizacion.alias": "Profile no tiene nombres alternativos.",
  "sucursal.nombre": "Se usa el nombre registrado.",
  "organizacion.nombre": "Se usa el nombre registrado.",
};

const servicioContrato: Partial<Record<Campo, Service>> = {
  "operacion.emergencias": "emergency", "operacion.presenciaNocturna": "nightStaff", "servicio.hospitalizacion": "hospitalization",
  "servicio.cirugia": "surgery", "servicio.exoticos": "exotic", "servicio.otros": "additional",
};

function fuenteDe(p: Propuesta, observaciones?: readonly string[]): Source {
  const proc = p.procedencia.filter((x) => !observaciones || observaciones.includes(x.observacion));
  const ultima = [...proc].sort((a, b) => porTexto(a.observadoEn, b.observadoEn)).at(-1);
  return { kind: ultima ? tipoFuentePresentacion[ultima.tipoFuente] : "Directorio ficticio", date: ultima?.observadoEn ?? "1970-01-01" };
}

function claim<T>(estado: EstadoFicha, valor: T | null, source: Source): Claim<T> {
  if (estado === "unknown") return { state: "unknown" };
  if (estado === "not-offered") return { state: "not-offered", source };
  if (estado === "unconfirmed") return { state: "unconfirmed", value: valor, source };
  if (valor === null) return { state: "unconfirmed", value: null, source };
  return { state: estado, value: valor, source };
}

const textoServicio = (campo: Campo, estado: EstadoFicha) =>
  estado === "confirmed" ? `Confirmado por la fuente (${campo.split(".")[1]}).` : `Referencia por verificar (${campo.split(".")[1]}).`;

export interface Proyeccion {
  /** Fichas modificadas por las propuestas aceptadas, con la forma exacta del contrato de LAB-05. */
  perfiles: Profile[];
  aplicadas: { propuesta: string; efecto: string }[];
  sinRepresentacion: { propuesta: string; campo: Campo | null; motivo: string }[];
}

export function proyectar(base: readonly Profile[], revision: ResultadoRevision): Proyeccion {
  const perfiles: Profile[] = structuredClone(base) as Profile[];
  const aplicadas: Proyeccion["aplicadas"] = [];
  const sinRepresentacion: Proyeccion["sinRepresentacion"] = [];
  const sucursal = (entidad: string): Branch | null => {
    const m = /^suc:([^/]+)\/(.+)$/.exec(entidad);
    return m ? perfiles.find((p) => p.slug === m[1])?.branches.find((b) => b.slug === m[2]) ?? null : null;
  };

  // Las marcas de vigencia van primero: una actualización aceptada en la misma revisión prevalece.
  const orden = [...revision.aceptadas].sort((a, b) =>
    Number(b.propuesta.tipo === "informacion-desactualizada") - Number(a.propuesta.tipo === "informacion-desactualizada"));
  for (const { propuesta: p, opcion } of orden) {
    const sinLugar = (motivo: string) => sinRepresentacion.push({ propuesta: p.id, campo: p.campo, motivo });
    if (p.tipo === "posible-duplicidad") { sinLugar("Las fusiones no se automatizan: se ejecutan a mano tras la revisión."); continue; }
    if (p.tipo === "nueva-organizacion" || p.tipo === "nueva-sucursal") { nuevaEntidad(p); continue; }
    const b = sucursal(p.entidad);
    if (p.tipo === "informacion-desactualizada") {
      if (!b) { sinLugar("Entidad sin ficha"); continue; }
      marcarDesactualizado(b, (p.detalle?.campos ?? []) as Campo[]);
      aplicadas.push({ propuesta: p.id, efecto: `${p.entidad}: campos marcados como desactualizados` });
      continue;
    }
    if (!p.campo) continue;
    const elegido = opcion === null ? p.propuesto
      : { estado: (p.opciones[opcion].confirmable ? (p.opciones[opcion].afirmacion === "niega" ? "not-offered" : "confirmed") : "unconfirmed") as EstadoFicha,
        valor: p.opciones[opcion].valor };
    const source = fuenteDe(p, opcion === null ? undefined : p.opciones[opcion].procedencia);
    if (!elegido) continue;
    if (carenciasContrato[p.campo] && !p.campo.startsWith("servicio.")) { sinLugar(carenciasContrato[p.campo]!); continue; }
    if (!b) { sinLugar("Campo de organización: el contrato de presentación solo tiene datos por sucursal."); continue; }
    aplicar(b, p.campo, elegido.estado, elegido.valor, source);
    aplicadas.push({ propuesta: p.id, efecto: `${p.entidad}: ${p.campo} → ${elegido.estado}` });
  }

  function aplicar(b: Branch, campo: Campo, estado: EstadoFicha, valor: Valor, source: Source) {
    const mutable = b as { -readonly [K in keyof Branch]: Branch[K] };
    if (campo === "operacion.horario") mutable.hours = claim<Week>(estado, valor as Week | null, source);
    else if (campo === "operacion.modalidad") {
      const mode = valor as Modalidad | null;
      mutable.availability = claim<Availability>(estado, mode ? { mode, label: modeLabels[mode], detail: "Propuesta aceptada en la revisión simulada de LAB-06.0." } : null, source);
    } else if (campo.startsWith("ubicacion.")) {
      const actual = b.location.state !== "unknown" && b.location.state !== "not-offered" && b.location.value
        ? b.location.value : { province: "", canton: "", address: "" };
      const clave = { "ubicacion.provincia": "province", "ubicacion.canton": "canton", "ubicacion.direccion": "address" }[campo as string] as keyof typeof actual;
      const nuevo = { ...actual, [clave]: String(valor ?? "") };
      const completo = nuevo.province && nuevo.canton && nuevo.address;
      mutable.location = claim(completo ? estado : "unconfirmed", nuevo, source);
    } else if (campo === "contacto.correo" || campo === "contacto.telefono") {
      const canal: Contact["channel"] = campo === "contacto.correo" ? "Correo" : "Línea de atención";
      const previos = b.contacts.state !== "unknown" && b.contacts.state !== "not-offered" && b.contacts.value ? b.contacts.value : [];
      const lista = [...previos.filter((c) => c.display !== valor), { channel: canal, display: String(valor) }];
      mutable.contacts = claim<readonly Contact[]>(b.contacts.state === "confirmed" && estado === "confirmed" ? "confirmed" : estado, lista, source);
    } else {
      const servicio = servicioContrato[campo] ?? "additional";
      const texto = typeof valor === "string" ? valor : textoServicio(campo, estado);
      mutable.services = { ...b.services, [servicio]: claim<string>(estado, estado === "not-offered" ? null : texto, source) };
    }
  }

  function marcarDesactualizado(b: Branch, campos: readonly Campo[]) {
    const mutable = b as { -readonly [K in keyof Branch]: Branch[K] };
    const vencer = <T>(c: Claim<T>): Claim<T> => c.state === "confirmed" ? { state: "outdated", value: c.value, source: c.source } : c;
    if (campos.some((c) => c.startsWith("ubicacion."))) mutable.location = vencer(b.location);
    if (campos.includes("operacion.horario")) mutable.hours = vencer(b.hours);
    if (campos.includes("operacion.modalidad")) mutable.availability = vencer(b.availability);
    if (campos.some((c) => c.startsWith("contacto."))) mutable.contacts = vencer(b.contacts);
    const services = { ...b.services };
    for (const c of campos) {
      const s = servicioContrato[c];
      if (s) services[s] = vencer(services[s]);
    }
    mutable.services = services;
  }

  function nuevaEntidad(p: Propuesta) {
    const d = p.detalle as { organizacion: string | null; nombre: string; sucursal: string | null; provincia: string | null; canton: string | null };
    const source = fuenteDe(p);
    const unknown = { state: "unknown" } as const;
    const slugSucursal = (d.sucursal ?? d.canton ?? "sede").normalize("NFD").replace(/[^\w\s-]/g, "").trim().toLowerCase().replace(/\s+/g, "-");
    const branch: Branch = {
      slug: slugSucursal, name: d.sucursal ?? `Sede ${d.canton ?? "por confirmar"}`,
      location: d.provincia && d.canton ? { state: "unconfirmed", value: { province: d.provincia, canton: d.canton, address: "Dirección por confirmar" }, source } : unknown,
      availability: unknown, hours: unknown, contacts: unknown,
      services: { emergency: unknown, nightStaff: unknown, hospitalization: unknown, surgery: unknown, exotic: unknown, additional: unknown },
      lastVerified: null,
    };
    if (p.tipo === "nueva-sucursal" && d.organizacion) {
      const perfil = perfiles.find((x) => `org:${x.slug}` === d.organizacion);
      if (!perfil) { sinRepresentacion.push({ propuesta: p.id, campo: null, motivo: "Organización inexistente" }); return; }
      (perfil as unknown as { branches: Branch[] }).branches = [...perfil.branches, branch];
      aplicadas.push({ propuesta: p.id, efecto: `${d.organizacion}: sucursal ${branch.slug} añadida sin datos confirmados` });
      return;
    }
    const slug = `propuesta-${p.entidad.replace(/^cand:org:/, "").replace(/[^a-z0-9-]/g, "-")}`;
    perfiles.push({ slug, name: d.nombre, scenario: "Propuesta pendiente de verificación", summary: d.nombre, branches: [branch] });
    aplicadas.push({ propuesta: p.id, efecto: `${slug}: organización añadida sin datos confirmados` });
  }

  // Solo se devuelven las fichas que cambian; el resto es idéntico al catálogo de partida.
  const original = new Map(base.map((p) => [p.slug, JSON.stringify(p)]));
  const modificados = perfiles.filter((p) => original.get(p.slug) !== JSON.stringify(p));
  return { perfiles: modificados, aplicadas, sinRepresentacion };
}
