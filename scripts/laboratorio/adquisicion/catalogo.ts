// Puerto de catálogo sobre el directorio experimental de LAB-05.1 (solo lectura).
// Los canales salen del contrato de presentación. El índice de identificadores sintéticos completa
// las fichas que todavía no los tienen; si ambos existen, prevalece el contrato.
import { readFileSync } from "node:fs";
import type {
  AdditionalServiceKey, Attention, Branch, Claim, Contact, ContactChannel, Profile, Service,
} from "../../../src/laboratorio/fichas/model.ts";
import { sourceLabels } from "../../../src/laboratorio/fichas/model.ts";
import { camposMultiples } from "./contratos.ts";
import type { Campo, OrganizacionCatalogo, PuertoCatalogo, SucursalCatalogo, ValorCatalogo, Valor } from "./contratos.ts";
import { normalizarCanton, normalizarProvincia } from "./geografia.ts";
import { limpiarNombre, normalizarCorreo, normalizarRed, normalizarTelefono, normalizarUrl } from "./normalizacion.ts";
import { plano } from "./texto.ts";

export interface IndiceIdentificadores {
  verificadoEn: string;
  organizaciones: Record<string, {
    alias?: string[]; web?: string; facebook?: string; instagram?: string;
    sucursales?: Record<string, { telefonos?: string[] }>;
  }>;
}

/** Clave de comparación de un valor booleano según el estado de LAB-05. */
function claveBooleana(estado: Claim<unknown>["state"]) {
  return estado === "not-offered" ? "no" : estado === "unconfirmed" ? "mencion" : "si";
}

const nombreFuente = ({ kind, date }: { kind: keyof typeof sourceLabels; date: string }) => `${sourceLabels[kind]} (${date})`;

function desdeClaim<T>(claim: Claim<T>, valor: (v: T) => Valor, clave: (v: T) => string): ValorCatalogo | undefined {
  if (claim.state === "unknown") return undefined;
  const fuente = nombreFuente(claim.source);
  if (claim.state === "not-offered") return { estado: "not-offered", valor: false, clave: "no", fecha: claim.source.date, fuente };
  if (claim.value === null) return { estado: claim.state, valor: null, clave: "mencion", fecha: claim.source.date, fuente };
  return { estado: claim.state, valor: valor(claim.value), clave: clave(claim.value), fecha: claim.source.date, fuente };
}

// Correspondencia entre el contrato de presentación y los campos del motor, en ambos sentidos.
export const campoServicio: Record<Service, Campo> = {
  emergency: "operacion.emergencias", nightStaff: "operacion.presenciaNocturna", hospitalization: "servicio.hospitalizacion",
  surgery: "servicio.cirugia", exotic: "servicio.exoticos", additional: "servicio.otros",
};
export const campoAdicional: Partial<Record<AdditionalServiceKey, Campo>> = {
  intensiveCare: "servicio.cuidadosIntensivos", imaging: "servicio.imagenes", laboratory: "servicio.laboratorio",
};
export const campoAtencion: Partial<Record<Attention, Campo>> = { inPerson24h: "operacion.atencion24h", onCall: "operacion.bajoLlamada" };
export const campoCanal: Record<ContactChannel, Campo> = {
  phone: "contacto.telefono", whatsapp: "contacto.whatsapp", email: "contacto.correo", website: "contacto.web",
  facebook: "contacto.facebook", instagram: "contacto.instagram", other: "contacto.otro",
};

function normalizarCanal(canal: ContactChannel, texto: string): string | null {
  if (canal === "phone" || canal === "whatsapp") return normalizarTelefono(texto);
  if (canal === "email") return normalizarCorreo(texto);
  if (canal === "website") return normalizarUrl(texto)?.url ?? null;
  if (canal === "other") return limpiarNombre(texto) || null;
  return normalizarRed(canal, texto);
}

/** Valores de un canal. Un valor de muestra que no se puede normalizar («Demo 01») no cuenta como dato. */
function desdeCanal(contactos: readonly Contact[], canal: ContactChannel): ValorCatalogo | undefined {
  const claims = contactos.filter((c) => c.channel === canal).map((c) => c.claim);
  const valores = claims.flatMap((claim) => {
    const valor = "value" in claim && claim.value ? normalizarCanal(canal, claim.value) : null;
    return valor && "source" in claim ? [{ estado: claim.state, valor, source: claim.source }] : [];
  });
  const principal = valores.find((v) => v.estado === "confirmed") ?? valores[0];
  if (!principal) {
    const negado = claims.find((c) => c.state === "not-offered");
    return negado && desdeClaim(negado, (v) => v, plano);
  }
  const clave = (v: string) => canal === "other" ? plano(v) : v;
  const lista = valores.filter((v) => v.estado === principal.estado).map((v) => clave(v.valor));
  const multiple = camposMultiples.includes(campoCanal[canal]);
  return { estado: principal.estado, valor: principal.valor, clave: multiple ? lista.join("|") : clave(principal.valor),
    ...(multiple ? { lista } : {}), fecha: principal.source.date, fuente: nombreFuente(principal.source) };
}

/** Cambios con fecha confirmados, con las mismas claves que produce la normalización del motor. */
function desdeCalendario(b: Branch, campo: "operacion.horarioEspecial" | "operacion.excepcion"): ValorCatalogo | undefined {
  const especial = campo === "operacion.horarioEspecial";
  const cambios = b.calendar.flatMap((c) => c.state === "confirmed" && (c.value.kind === "special-hours") === especial
    ? [{ ...c.value, source: c.source }] : []);
  if (!cambios.length) return undefined;
  const tipo = (kind: string) => kind === "closure" ? "cierre" as const : "horario" as const;
  const lista = cambios.map((c) => especial ? `${c.from}|${plano(c.hours ?? "")}` : `${c.from}..${c.to}|${tipo(c.kind)}`);
  const [c] = cambios;
  return { estado: "confirmed", clave: lista.join("|"), lista, fecha: c.source.date, fuente: nombreFuente(c.source),
    valor: especial ? { fecha: c.from, horario: c.hours ?? "", motivo: c.detail } : { desde: c.from, hasta: c.to, tipo: tipo(c.kind), detalle: c.detail } };
}

export function valoresSucursal(b: Branch): Partial<Record<Campo, ValorCatalogo>> {
  const v: Partial<Record<Campo, ValorCatalogo>> = {};
  const poner = (campo: Campo, valor: ValorCatalogo | undefined) => { if (valor) v[campo] = valor; };
  const provincia = b.location.state !== "unknown" && "value" in b.location && b.location.value ? normalizarProvincia(b.location.value.province) : null;
  poner("ubicacion.provincia", desdeClaim(b.location, (l) => provincia ?? l.province, () => plano(provincia ?? "")));
  poner("ubicacion.canton", desdeClaim(b.location, (l) => normalizarCanton(l.canton, provincia) ?? l.canton, (l) => plano(l.canton)));
  poner("ubicacion.direccion", desdeClaim(b.address, (d) => d, plano));
  poner("ubicacion.distrito", desdeClaim(b.district, (d) => d, plano));
  poner("ubicacion.coordenadas", desdeClaim(b.coordinates, (c) => c, (c) => `${c.lat.toFixed(3)},${c.lng.toFixed(3)}`));
  poner("operacion.horario", desdeClaim(b.hours, (w) => w, (w) => w.join("|")));
  poner("operacion.modalidad", desdeClaim(b.availability, (a) => a.mode, (a) => a.mode));
  for (const campo of ["operacion.horarioEspecial", "operacion.excepcion"] as const) poner(campo, desdeCalendario(b, campo));
  // La modalidad registrada implica estos indicadores con el mismo estado; no se deducen otros.
  if (b.availability.state !== "unknown" && b.availability.state !== "not-offered" && b.availability.value) {
    const derivado = { estado: b.availability.state, valor: true, clave: "si", fecha: b.availability.source.date,
      fuente: nombreFuente(b.availability.source) } as const;
    if (b.availability.value.mode === "always") v["operacion.atencion24h"] = { ...derivado };
    if (b.availability.value.mode === "on-call") v["operacion.bajoLlamada"] = { ...derivado };
  }
  // Lo declarado de forma expresa prevalece sobre lo que implica la modalidad.
  const booleano = (claim: Claim<string>) => desdeClaim(claim, () => true, () => claveBooleana(claim.state));
  for (const [hecho, campo] of Object.entries(campoAtencion) as [Attention, Campo][]) poner(campo, booleano(b.attention[hecho]));
  for (const canal of ["phone", "whatsapp", "email", "other"] as const) poner(campoCanal[canal], desdeCanal(b.contacts, canal));
  for (const [servicio, campo] of Object.entries(campoServicio) as [Service, Campo][]) {
    const claim = b.services[servicio];
    poner(campo, campo === "servicio.otros" ? desdeClaim(claim, (t) => t, plano) : booleano(claim));
  }
  for (const { service, claim } of b.additionalServices) {
    const campo = campoAdicional[service];
    if (campo) poner(campo, booleano(claim));
  }
  return v;
}

export function construirCatalogo(perfiles: readonly Profile[], indice: IndiceIdentificadores): OrganizacionCatalogo[] {
  const desconocidas = Object.keys(indice.organizaciones).filter((slug) => !perfiles.some((p) => p.slug === slug));
  if (desconocidas.length) throw new Error(`Índice de identificadores con organizaciones inexistentes: ${desconocidas.join(", ")}`);
  const fecha = indice.verificadoEn;
  const registro = (valor: Valor, clave: string, lista?: string[]): ValorCatalogo =>
    ({ estado: "confirmed", valor, clave, fecha, fuente: `Índice de identificadores (${fecha})`, lista });
  return perfiles.map((p) => {
    const extra = indice.organizaciones[p.slug] ?? {};
    const valores: Partial<Record<Campo, ValorCatalogo>> = {
      "organizacion.nombre": registro(p.name, plano(p.name)),
    };
    const alias = [...p.aliases.flatMap((a) => a.state === "confirmed" ? [a.value] : []), ...(extra.alias ?? [])];
    const declarado = p.aliases.find((a) => a.state === "confirmed");
    if (alias.length) {
      const claves = alias.map(plano);
      valores["organizacion.alias"] = declarado ? { ...desdeClaim(declarado, (a) => a, plano)!, clave: claves.join("|"), lista: claves }
        : registro(alias[0], claves.join("|"), claves);
    }
    for (const [canal, indice] of [["website", extra.web], ["facebook", extra.facebook], ["instagram", extra.instagram]] as const) {
      const respaldo = indice ? normalizarCanal(canal, indice) : null;
      const valor = desdeCanal(p.contacts, canal) ?? (respaldo ? registro(respaldo, respaldo) : undefined);
      if (valor) valores[campoCanal[canal]] = valor;
    }
    const identificador = (campo: Campo) => valores[campo]?.estado === "confirmed" ? [String(valores[campo].valor)] : [];
    const dominios = identificador("contacto.web").map((url) => normalizarUrl(url)!.dominio);
    const redes = [...identificador("contacto.facebook"), ...identificador("contacto.instagram")];
    const sucursales: SucursalCatalogo[] = p.branches.map((b) => {
      const v = valoresSucursal(b);
      const indexados = (extra.sucursales?.[b.slug]?.telefonos ?? []).map((t) => {
        const n = normalizarTelefono(t);
        if (!n) throw new Error(`Teléfono inválido en el índice: ${p.slug}/${b.slug}`);
        return n;
      });
      const propio = v["contacto.telefono"];
      if (!propio && indexados.length) v["contacto.telefono"] = registro(indexados[0], indexados.join("|"), indexados);
      const telefonos = [...new Set([...(propio?.estado === "confirmed" ? propio.lista ?? [] : []), ...indexados])];
      return {
        id: b.id, slug: b.slug, nombre: b.name,
        provincia: v["ubicacion.provincia"]?.estado === "confirmed" ? String(v["ubicacion.provincia"].valor) : undefined,
        canton: v["ubicacion.canton"]?.estado === "confirmed" ? String(v["ubicacion.canton"].valor) : undefined,
        telefonos, correos: v["contacto.correo"]?.lista ?? [], valores: v,
      };
    });
    return {
      id: p.id, slug: p.slug, nombre: p.name, alias,
      dominios, redes, valores, sucursales,
    };
  });
}

export class CatalogoExperimental implements PuertoCatalogo {
  readonly nombre = "directorio-experimental-lab-05-1";
  private readonly datos: OrganizacionCatalogo[];
  private readonly origen: readonly Profile[];
  constructor(perfiles: readonly Profile[], indice: IndiceIdentificadores) {
    this.origen = perfiles;
    this.datos = construirCatalogo(perfiles, indice);
  }
  static desdeArchivo(perfiles: readonly Profile[], rutaIndice: string | URL) {
    return new CatalogoExperimental(perfiles, JSON.parse(readFileSync(rutaIndice, "utf8")));
  }
  organizaciones() { return this.datos; }
  perfiles() { return this.origen; }
}
