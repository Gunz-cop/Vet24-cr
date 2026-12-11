// Adaptador al contrato de presentación (Profile y Claim), ampliado en LAB-05.2.
// Proyecta en memoria las propuestas aceptadas sobre una copia de las fichas. No escribe nada.
// Cada campo recibe su propia procedencia y su plazo de vigencia. Lo que no se proyecta se declara.
import type {
  AdditionalServiceKey, Attention, Availability, Branch, CalendarChange, Claim, Contact, ContactChannel, Coordinates,
  Profile, Service, Source, Week,
} from "../../../src/laboratorio/fichas/model.ts";
import { modeLabels } from "../../../src/laboratorio/fichas/schedule.ts";
import { campoAdicional, campoAtencion, campoCanal, campoServicio } from "./correspondencia.ts";
import type { Campo, EstadoFicha, Excepcion, HorarioEspecial, Modalidad, Propuesta, Valor } from "./contratos.ts";
import { camposMultiples, camposOrganizacion, familia } from "./contratos.ts";
import type { Politica } from "./politica.ts";
import { etiqueta } from "./propuestas.ts";
import type { ResultadoRevision } from "./revision.ts";
import { porTexto } from "./texto.ts";

/** Campos del motor que el adaptador no proyecta, con su motivo. */
export const carenciasContrato: Readonly<Partial<Record<Campo, string>>> = {
  "operacion.horarioExtendido": "Lo expresa la modalidad de atención; no se duplica como dato aparte.",
  "sucursal.nombre": "Se usa el nombre registrado.",
  "organizacion.nombre": "Se usa el nombre registrado.",
};

function invertir<K extends string>(mapa: Partial<Record<K, Campo>>) {
  return new Map((Object.entries(mapa) as [K, Campo][]).map(([clave, campo]) => [campo, clave]));
}
const servicioDe = invertir<Service>(campoServicio);
const adicionalDe = invertir<AdditionalServiceKey>(campoAdicional);
const atencionDe = invertir<Attention>(campoAtencion);
const canalDe = invertir<ContactChannel>(campoCanal);

const sumarDias = (fecha: string, dias: number) => new Date(Date.parse(fecha) + dias * 86_400_000).toISOString().slice(0, 10);

/** La observación más reciente. Si el dato queda acreditado, solo cuentan las fuentes capaces de acreditarlo. */
function fuenteDe(p: Propuesta, estado: EstadoFicha, politica: Politica, observaciones?: readonly string[]): Source {
  const capaz = ({ tipoFuente }: Propuesta["procedencia"][number]) =>
    estado === "confirmed" ? politica.fuentes[tipoFuente].puedeConfirmar
      : estado === "not-offered" ? politica.fuentes[tipoFuente].puedeNegar : true;
  const todas = p.procedencia.filter((x) => !observaciones || observaciones.includes(x.observacion))
    .sort((a, b) => porTexto(a.observadoEn, b.observadoEn));
  const ultima = todas.filter(capaz).at(-1) ?? todas.at(-1);
  if (!ultima) throw new Error(`${p.id}: propuesta sin procedencia`);
  const vigente = p.campo && (estado === "confirmed" || estado === "not-offered")
    ? { validUntil: sumarDias(ultima.observadoEn, politica.vigencia[familia(p.campo)].vigenteDias) } : {};
  return { kind: ultima.tipoFuente, date: ultima.observadoEn, acquired: ultima.adquiridoEn, ...vigente, reference: ultima.observacion };
}

function claim<T>(estado: EstadoFicha, valor: T | null, source: Source): Claim<T> {
  if (estado === "unknown") return { state: "unknown" };
  if (estado === "not-offered") return { state: "not-offered", source };
  if (estado === "unconfirmed") return { state: "unconfirmed", value: valor, source };
  if (valor === null) return { state: "unconfirmed", value: null, source };
  return { state: estado, value: valor, source };
}

export interface Proyeccion {
  /** Fichas modificadas por las propuestas aceptadas, con la forma exacta del contrato de presentación. */
  perfiles: Profile[];
  aplicadas: { propuesta: string; efecto: string }[];
  sinRepresentacion: { propuesta: string; campo: Campo | null; motivo: string }[];
}

export function proyectar(base: readonly Profile[], revision: ResultadoRevision, politica: Politica): Proyeccion {
  const perfiles: Profile[] = structuredClone(base) as Profile[];
  const aplicadas: Proyeccion["aplicadas"] = [];
  const sinRepresentacion: Proyeccion["sinRepresentacion"] = [];
  const organizacion = (id: string) => perfiles.find((p) => p.id === id);
  const sucursal = (id: string) => perfiles.flatMap((p) => [...p.branches]).find((b) => b.id === id);

  // Las marcas de vigencia van primero: una actualización aceptada en la misma revisión prevalece.
  const orden = [...revision.aceptadas].sort((a, b) =>
    Number(b.propuesta.tipo === "informacion-desactualizada") - Number(a.propuesta.tipo === "informacion-desactualizada"));
  for (const { propuesta: p, opcion } of orden) {
    const sinLugar = (motivo: string) => sinRepresentacion.push({ propuesta: p.id, campo: p.campo, motivo });
    if (p.tipo === "posible-duplicidad") { sinLugar("Las fusiones no se automatizan: se ejecutan a mano tras la revisión."); continue; }
    if (p.tipo === "nueva-organizacion" || p.tipo === "nueva-sucursal") { nuevaEntidad(p); continue; }
    const b = sucursal(p.entidad);
    if (p.tipo === "informacion-desactualizada") {
      if (!b) { sinLugar("Sucursal sin ficha."); continue; }
      marcarDesactualizado(b, (p.detalle?.campos ?? []) as Campo[]);
      aplicadas.push({ propuesta: p.id, efecto: `${p.entidad}: campos marcados como desactualizados` });
      continue;
    }
    if (!p.campo) continue;
    const elegido = opcion === null ? p.propuesto
      : { estado: (p.opciones[opcion].confirmable ? (p.opciones[opcion].afirmacion === "niega" ? "not-offered" : "confirmed") : "unconfirmed") as EstadoFicha,
        valor: p.opciones[opcion].valor };
    if (!elegido) continue;
    const carencia = carenciasContrato[p.campo];
    if (carencia) { sinLugar(carencia); continue; }
    const source = fuenteDe(p, elegido.estado, politica, opcion === null ? undefined : p.opciones[opcion].procedencia);
    if (camposOrganizacion.includes(p.campo)) {
      const o = organizacion(p.entidad);
      if (!o) { sinLugar("Organización sin ficha."); continue; }
      if (p.campo === "organizacion.alias") o.aliases = [...o.aliases, claim(elegido.estado, texto(elegido.valor), source)];
      else o.contacts = conContacto(o.contacts, p.campo, elegido.estado, elegido.valor, source);
    } else {
      if (!b) { sinLugar("Sucursal sin ficha."); continue; }
      aplicar(b, p.campo, elegido.estado, elegido.valor, source);
    }
    aplicadas.push({ propuesta: p.id, efecto: `${p.entidad}: ${p.campo} → ${elegido.estado}` });
  }

  function texto(valor: Valor) {
    return typeof valor === "string" ? valor : null;
  }

  /** Los canales múltiples acumulan valores; los de valor único sustituyen el anterior. */
  function conContacto(previos: readonly Contact[], campo: Campo, estado: EstadoFicha, valor: Valor, source: Source): Contact[] {
    const channel = canalDe.get(campo)!;
    // «instagram:usuario» es la clave del motor; la ficha muestra «@usuario».
    const visible = texto(valor)?.replace(/^(facebook|instagram):/, "@") ?? null;
    const sustituye = (c: Contact) => c.channel === channel &&
      (!camposMultiples.includes(campo) || !("value" in c.claim) || c.claim.value === null || c.claim.value === visible);
    return [...previos.filter((c) => !sustituye(c)), { channel, claim: claim(estado, visible, source) }];
  }

  function conCambio(b: Branch, cambio: CalendarChange, estado: EstadoFicha, source: Source) {
    // Un cambio con fechas caduca cuando termina, no por antigüedad.
    const { validUntil: _plazo, ...procedencia } = source;
    const nuevo = claim(estado, cambio, estado === "confirmed" ? { ...procedencia, validUntil: cambio.to } : procedencia);
    const mismo = (c: Claim<CalendarChange>) => "value" in c && c.value?.kind === cambio.kind && c.value.from === cambio.from && c.value.to === cambio.to;
    b.calendar = [...b.calendar.filter((c) => !mismo(c)), nuevo];
  }

  function aplicar(b: Branch, campo: Campo, estado: EstadoFicha, valor: Valor, source: Source) {
    const servicio = servicioDe.get(campo), adicional = adicionalDe.get(campo), hecho = atencionDe.get(campo);
    const descripcion = () => claim(estado, texto(valor) ?? (estado === "confirmed" ? `La fuente declara ${etiqueta(campo)}.` : null), source);
    if (campo === "operacion.horario") b.hours = claim(estado, valor as Week | null, source);
    else if (campo === "operacion.modalidad") {
      const mode = valor as Modalidad | null;
      b.availability = claim<Availability>(estado, mode ? { mode, label: modeLabels[mode], detail: "Propuesta aceptada en la revisión simulada de LAB-06.0." } : null, source);
    } else if (campo === "operacion.horarioEspecial") {
      const { fecha, horario, motivo } = valor as HorarioEspecial;
      conCambio(b, { kind: "special-hours", from: fecha, to: fecha, hours: horario, detail: motivo }, estado, source);
    } else if (campo === "operacion.excepcion") {
      const { desde, hasta, tipo, detalle } = valor as Excepcion;
      conCambio(b, { kind: tipo === "cierre" ? "closure" : "temporary-exception", from: desde, to: hasta, hours: null, detail: detalle }, estado, source);
    } else if (campo === "ubicacion.provincia" || campo === "ubicacion.canton") {
      const actual = "value" in b.location && b.location.value ? b.location.value : { province: "", canton: "" };
      const nuevo = { ...actual, [campo === "ubicacion.provincia" ? "province" : "canton"]: texto(valor) ?? "" };
      b.location = claim(nuevo.province && nuevo.canton ? estado : "unconfirmed", nuevo, source);
    } else if (campo === "ubicacion.direccion") b.address = claim(estado, texto(valor), source);
    else if (campo === "ubicacion.distrito") b.district = claim(estado, texto(valor), source);
    else if (campo === "ubicacion.coordenadas") b.coordinates = claim(estado, valor as Coordinates | null, source);
    else if (canalDe.has(campo)) b.contacts = conContacto(b.contacts, campo, estado, valor, source);
    else if (hecho) b.attention = { ...b.attention, [hecho]: descripcion() };
    else if (adicional) b.additionalServices = [...b.additionalServices.filter((x) => x.service !== adicional), { service: adicional, claim: descripcion() }];
    else if (servicio) b.services = { ...b.services, [servicio]: descripcion() };
    else throw new Error(`${campo}: campo sin lugar en el contrato ni carencia declarada`);
  }

  function marcarDesactualizado(b: Branch, campos: readonly Campo[]) {
    const vencer = <T>(c: Claim<T>): Claim<T> => c.state === "confirmed" ? { state: "outdated", value: c.value, source: c.source } : c;
    const vence = (campo: Campo | undefined) => campo !== undefined && campos.includes(campo);
    if (vence("ubicacion.provincia") || vence("ubicacion.canton")) b.location = vencer(b.location);
    if (vence("ubicacion.distrito")) b.district = vencer(b.district);
    if (vence("ubicacion.direccion")) b.address = vencer(b.address);
    if (vence("ubicacion.coordenadas")) b.coordinates = vencer(b.coordinates);
    if (vence("operacion.horario")) b.hours = vencer(b.hours);
    if (vence("operacion.modalidad")) b.availability = vencer(b.availability);
    b.contacts = b.contacts.map((c) => vence(campoCanal[c.channel]) ? { ...c, claim: vencer(c.claim) } : c);
    b.additionalServices = b.additionalServices.map((x) => vence(campoAdicional[x.service]) ? { ...x, claim: vencer(x.claim) } : x);
    const attention = { ...b.attention };
    for (const [campo, hecho] of atencionDe) if (vence(campo)) attention[hecho] = vencer(attention[hecho]);
    b.attention = attention;
    const services = { ...b.services };
    for (const [campo, servicio] of servicioDe) if (vence(campo)) services[servicio] = vencer(services[servicio]);
    b.services = services;
  }

  function nuevaEntidad(p: Propuesta) {
    const d = p.detalle as { organizacion: string | null; nombre: string; sucursal: string | null; provincia: string | null; canton: string | null };
    const source = fuenteDe(p, "unconfirmed", politica);
    const unknown = { state: "unknown" } as const;
    const slugSucursal = (d.sucursal ?? d.canton ?? "sede").normalize("NFD").replace(/[^\w\s-]/g, "").trim().toLowerCase().replace(/\s+/g, "-");
    const slug = `propuesta-${p.entidad.replace(/^cand:org:/, "").replace(/[^a-z0-9-]/g, "-")}`;
    const branch: Branch = {
      id: p.tipo === "nueva-sucursal" ? p.entidad.replace(/^cand:/, "") : `suc:${slug}/${slugSucursal}`,
      slug: slugSucursal, name: d.sucursal ?? `Sede ${d.canton ?? "por confirmar"}`,
      location: d.provincia && d.canton ? { state: "unconfirmed", value: { province: d.provincia, canton: d.canton }, source } : unknown,
      district: unknown, address: unknown, coordinates: unknown, availability: unknown, hours: unknown,
      attention: { effective: unknown, inPerson: unknown, inPerson24h: unknown, onCall: unknown },
      calendar: [], contacts: [], additionalServices: [],
      services: { emergency: unknown, nightStaff: unknown, hospitalization: unknown, surgery: unknown, exotic: unknown, additional: unknown },
      lastVerified: null,
    };
    if (p.tipo === "nueva-sucursal" && d.organizacion) {
      const perfil = organizacion(d.organizacion);
      if (!perfil) { sinRepresentacion.push({ propuesta: p.id, campo: null, motivo: "Organización inexistente" }); return; }
      perfil.branches = [...perfil.branches, branch];
      aplicadas.push({ propuesta: p.id, efecto: `${d.organizacion}: sucursal ${branch.slug} añadida sin datos confirmados` });
      return;
    }
    perfiles.push({ id: `org:${slug}`, slug, name: d.nombre, aliases: [], contacts: [], scenario: "Propuesta pendiente de verificación", summary: d.nombre, branches: [branch] });
    aplicadas.push({ propuesta: p.id, efecto: `${slug}: organización añadida sin datos confirmados` });
  }

  // Solo se devuelven las fichas que cambian; el resto es idéntico al catálogo de partida.
  const original = new Map(base.map((p) => [p.slug, JSON.stringify(p)]));
  const modificados = perfiles.filter((p) => original.get(p.slug) !== JSON.stringify(p));
  return { perfiles: modificados, aplicadas, sinRepresentacion };
}
