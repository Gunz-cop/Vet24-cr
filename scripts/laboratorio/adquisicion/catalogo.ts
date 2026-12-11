// Puerto de catálogo sobre el directorio experimental de LAB-05.1 (solo lectura).
// El contrato de presentación no guarda teléfonos, dominios ni redes (limitaciones L1 y L3 de F4):
// el motor los mantiene aparte, en un índice de identificadores sintéticos.
import { readFileSync } from "node:fs";
import type { Branch, Claim, Profile, Service } from "../../../src/laboratorio/fichas/model.ts";
import type { Campo, OrganizacionCatalogo, PuertoCatalogo, SucursalCatalogo, ValorCatalogo, Valor } from "./contratos.ts";
import { normalizarCanton, normalizarProvincia } from "./geografia.ts";
import { normalizarCorreo, normalizarRed, normalizarTelefono, normalizarUrl } from "./normalizacion.ts";
import { plano } from "./texto.ts";

export interface IndiceIdentificadores {
  verificadoEn: string;
  organizaciones: Record<string, {
    alias?: string[]; web?: string; facebook?: string; instagram?: string;
    sucursales?: Record<string, { telefonos?: string[] }>;
  }>;
}

export const idOrganizacion = (slug: string) => `org:${slug}`;
export const idSucursal = (org: string, sucursal: string) => `suc:${org}/${sucursal}`;

/** Clave de comparación de un valor booleano según el estado de LAB-05. */
function claveBooleana(estado: Claim<unknown>["state"]) {
  return estado === "not-offered" ? "no" : estado === "unconfirmed" ? "mencion" : "si";
}

function desdeClaim<T>(claim: Claim<T>, valor: (v: T) => Valor, clave: (v: T) => string): ValorCatalogo | undefined {
  if (claim.state === "unknown") return undefined;
  const fuente = `${claim.source.kind} (${claim.source.date})`;
  if (claim.state === "not-offered") return { estado: "not-offered", valor: false, clave: "no", fecha: claim.source.date, fuente };
  if (claim.value === null) return { estado: claim.state, valor: null, clave: "mencion", fecha: claim.source.date, fuente };
  return { estado: claim.state, valor: valor(claim.value), clave: clave(claim.value), fecha: claim.source.date, fuente };
}

const servicios: Record<Service, Campo> = {
  emergency: "operacion.emergencias", nightStaff: "operacion.presenciaNocturna", hospitalization: "servicio.hospitalizacion",
  surgery: "servicio.cirugia", exotic: "servicio.exoticos", additional: "servicio.otros",
};

export function valoresSucursal(b: Branch): Partial<Record<Campo, ValorCatalogo>> {
  const v: Partial<Record<Campo, ValorCatalogo>> = {};
  const poner = (campo: Campo, valor: ValorCatalogo | undefined) => { if (valor) v[campo] = valor; };
  const provincia = b.location.state !== "unknown" && "value" in b.location && b.location.value ? normalizarProvincia(b.location.value.province) : null;
  poner("ubicacion.provincia", desdeClaim(b.location, (l) => provincia ?? l.province, () => plano(provincia ?? "")));
  poner("ubicacion.canton", desdeClaim(b.location, (l) => normalizarCanton(l.canton, provincia) ?? l.canton, (l) => plano(l.canton)));
  poner("ubicacion.direccion", desdeClaim(b.location, (l) => l.address, (l) => plano(l.address)));
  poner("operacion.horario", desdeClaim(b.hours, (w) => w, (w) => w.join("|")));
  poner("operacion.modalidad", desdeClaim(b.availability, (a) => a.mode, (a) => a.mode));
  // La modalidad registrada implica estos indicadores con el mismo estado; no se deducen otros.
  if (b.availability.state !== "unknown" && b.availability.state !== "not-offered" && b.availability.value) {
    const derivado = { estado: b.availability.state, valor: true, clave: "si", fecha: b.availability.source.date,
      fuente: `${b.availability.source.kind} (${b.availability.source.date})` } as const;
    if (b.availability.value.mode === "always") v["operacion.atencion24h"] = { ...derivado };
    if (b.availability.value.mode === "on-call") v["operacion.bajoLlamada"] = { ...derivado };
  }
  const correos = b.contacts.state !== "unknown" && b.contacts.state !== "not-offered" && b.contacts.value
    ? b.contacts.value.filter((c) => c.channel === "Correo").map((c) => normalizarCorreo(c.display)).filter((c): c is string => !!c) : [];
  if (correos.length && b.contacts.state !== "unknown" && b.contacts.state !== "not-offered") {
    v["contacto.correo"] = { estado: b.contacts.state, valor: correos[0], clave: correos.join("|"), lista: correos,
      fecha: b.contacts.source.date, fuente: `${b.contacts.source.kind} (${b.contacts.source.date})` };
  }
  for (const [servicio, campo] of Object.entries(servicios) as [Service, Campo][]) {
    const claim = b.services[servicio];
    poner(campo, campo === "servicio.otros" ? desdeClaim(claim, (t) => t, (t) => plano(t))
      : desdeClaim(claim, () => claim.state !== "not-offered", () => claveBooleana(claim.state)));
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
    const web = extra.web ? normalizarUrl(extra.web) : null;
    const redes = [extra.facebook && normalizarRed("facebook", extra.facebook), extra.instagram && normalizarRed("instagram", extra.instagram)]
      .filter((r): r is string => !!r);
    const valores: Partial<Record<Campo, ValorCatalogo>> = {
      "organizacion.nombre": registro(p.name, plano(p.name)),
    };
    if (extra.alias?.length) valores["organizacion.alias"] = registro(extra.alias[0], extra.alias.map(plano).join("|"), extra.alias.map(plano));
    if (web) valores["contacto.web"] = registro(web.url, web.url);
    if (extra.facebook) valores["contacto.facebook"] = registro(redes.find((r) => r.startsWith("facebook:"))!, redes.find((r) => r.startsWith("facebook:"))!);
    if (extra.instagram) valores["contacto.instagram"] = registro(redes.find((r) => r.startsWith("instagram:"))!, redes.find((r) => r.startsWith("instagram:"))!);
    const sucursales: SucursalCatalogo[] = p.branches.map((b) => {
      const v = valoresSucursal(b);
      const telefonos = (extra.sucursales?.[b.slug]?.telefonos ?? []).map((t) => {
        const n = normalizarTelefono(t);
        if (!n) throw new Error(`Teléfono inválido en el índice: ${p.slug}/${b.slug}`);
        return n;
      });
      if (telefonos.length) v["contacto.telefono"] = registro(telefonos[0], telefonos.join("|"), telefonos);
      return {
        id: idSucursal(p.slug, b.slug), slug: b.slug, nombre: b.name,
        provincia: v["ubicacion.provincia"]?.estado === "confirmed" ? String(v["ubicacion.provincia"].valor) : undefined,
        canton: v["ubicacion.canton"]?.estado === "confirmed" ? String(v["ubicacion.canton"].valor) : undefined,
        telefonos, correos: v["contacto.correo"]?.lista ?? [], valores: v,
      };
    });
    return {
      id: idOrganizacion(p.slug), slug: p.slug, nombre: p.name, alias: extra.alias ?? [],
      dominios: web ? [web.dominio] : [], redes, valores, sucursales,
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
