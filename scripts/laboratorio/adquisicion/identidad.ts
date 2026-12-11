// Identificación de organizaciones y sucursales. Nunca fusiona: vincula con el catálogo cuando la
// evidencia lo sostiene y, si hay dudas, abre un candidato y una coincidencia para revisión humana.
//
// Reglas, por orden:
//  1. Un identificador fuerte (teléfono, correo, dominio propio o cuenta social) compartido con una
//     sola organización → vínculo de confianza alta.
//  2. Identificadores fuertes de varias organizaciones → coincidencia para revisión; no se vincula.
//  3. Nombre distintivo equivalente sin identificadores en conflicto → vínculo de confianza media.
//  4. Nombre similar sin conflicto → candidato y coincidencia (posible duplicidad).
//  5. Nombre similar con identificadores distintos → organización distinta; se anota el parecido.
import type {
  Campo, Candidato, CoincidenciaPosible, OrganizacionCatalogo, RegistroNormalizado, SucursalCatalogo, Vinculo,
} from "./contratos.ts";
import { esCampoOrganizacion, tokensNombre } from "./normalizacion.ts";
import type { Politica } from "./politica.ts";
import { corto, distancia, plano, porTexto } from "./texto.ts";

export interface ResultadoIdentidad {
  vinculos: Vinculo[];
  candidatos: Candidato[];
  coincidencias: CoincidenciaPosible[];
  /** Entidad que recibe las observaciones de cada registro, por tipo de campo. */
  asignacion: Map<string, { organizacion: string | null; sucursal: string | null }>;
  sinAsignar: { registro: string; motivo: string; campos: Campo[] }[];
}

/** Similitud de conjuntos de tokens. Una variante a distancia 1 (tokens de 5+ letras) cuenta 0,9. */
export function similitudNombres(a: readonly string[], b: readonly string[]): number {
  if (!a.length || !b.length) return 0;
  let suma = 0;
  const usados = new Set<number>();
  for (const t of a) {
    let mejor = 0, indice = -1;
    b.forEach((u, i) => {
      if (usados.has(i)) return;
      const s = t === u ? 1 : t.length >= 5 && u.length >= 5 && distancia(t, u) === 1 ? 0.9 : 0;
      if (s > mejor) { mejor = s; indice = i; }
    });
    if (indice >= 0) usados.add(indice);
    suma += mejor;
  }
  return Math.round((suma / (a.length + b.length - suma)) * 1000) / 1000;
}

interface Indices {
  telefono: Map<string, { org: string; suc: string }[]>;
  correo: Map<string, { org: string; suc: string }[]>;
  dominio: Map<string, string[]>;
  red: Map<string, string[]>;
  nombres: Map<string, string[][]>;
}

function indexar(orgs: readonly OrganizacionCatalogo[], politica: Politica): Indices {
  const ix: Indices = { telefono: new Map(), correo: new Map(), dominio: new Map(), red: new Map(), nombres: new Map() };
  const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => m.set(k, [...(m.get(k) ?? []), v]);
  for (const o of orgs) {
    ix.nombres.set(o.id, [o.nombre, ...o.alias].map((n) => tokensNombre(n, politica)).filter((t) => t.length));
    for (const d of o.dominios) if (!politica.identidad.dominiosCompartidos.includes(d)) push(ix.dominio, d, o.id);
    for (const r of o.redes) push(ix.red, r, o.id);
    for (const s of o.sucursales) {
      for (const t of s.telefonos) push(ix.telefono, t, { org: o.id, suc: s.id });
      for (const c of s.correos) push(ix.correo, c, { org: o.id, suc: s.id });
    }
  }
  return ix;
}

function identificadoresFuertes(r: RegistroNormalizado, ix: Indices) {
  const porOrg = new Map<string, string[]>();
  const anotar = (org: string, motivo: string) => porOrg.set(org, [...new Set([...(porOrg.get(org) ?? []), motivo])]);
  for (const t of r.claves.telefonos) for (const x of ix.telefono.get(t) ?? []) anotar(x.org, `teléfono compartido ${t}`);
  for (const c of r.claves.correos) for (const x of ix.correo.get(c) ?? []) anotar(x.org, `correo compartido ${c}`);
  for (const d of r.claves.dominios) for (const o of ix.dominio.get(d) ?? []) anotar(o, `dominio compartido ${d}`);
  for (const red of r.claves.redes) for (const o of ix.red.get(red) ?? []) anotar(o, `cuenta compartida ${red}`);
  return porOrg;
}

/** Identificadores del mismo tipo presentes en ambos lados y ninguno compartido. */
function conflicto(r: RegistroNormalizado, o: OrganizacionCatalogo): string | null {
  const telefonos = o.sucursales.flatMap((s) => s.telefonos);
  if (r.claves.telefonos.length && telefonos.length && !r.claves.telefonos.some((t) => telefonos.includes(t))) return "teléfonos distintos";
  if (r.claves.dominios.length && o.dominios.length && !r.claves.dominios.some((d) => o.dominios.includes(d))) return "dominios distintos";
  for (const red of ["facebook:", "instagram:"]) {
    const a = r.claves.redes.filter((x) => x.startsWith(red)), b = o.redes.filter((x) => x.startsWith(red));
    if (a.length && b.length && !a.some((x) => b.includes(x))) return "cuentas sociales distintas";
  }
  return null;
}

function mejorNombre(r: RegistroNormalizado, orgs: readonly OrganizacionCatalogo[], ix: Indices) {
  const puntuados = orgs.map((o) => ({
    org: o, puntuacion: Math.max(0, ...(ix.nombres.get(o.id) ?? []).map((t) => similitudNombres(r.claves.nombre, t))),
  })).filter((x) => x.puntuacion > 0);
  puntuados.sort((a, b) => b.puntuacion - a.puntuacion || porTexto(a.org.id, b.org.id));
  return puntuados;
}

function sucursalDe(r: RegistroNormalizado, o: OrganizacionCatalogo, politica: Politica):
  { sucursal: SucursalCatalogo | null; motivo: string; nueva: boolean } {
  const porTelefono = o.sucursales.filter((s) => s.telefonos.some((t) => r.claves.telefonos.includes(t)));
  if (porTelefono.length === 1) return { sucursal: porTelefono[0], motivo: "teléfono de la sucursal", nueva: false };
  const porCorreo = o.sucursales.filter((s) => s.correos.some((c) => r.claves.correos.includes(c)));
  if (porCorreo.length === 1) return { sucursal: porCorreo[0], motivo: "correo de la sucursal", nueva: false };
  const nombre = r.sucursal ? tokensNombre(r.sucursal, politica) : [];
  if (r.claves.canton) {
    const enCanton = o.sucursales.filter((s) => s.canton === r.claves.canton && (!r.claves.provincia || s.provincia === r.claves.provincia));
    if (enCanton.length === 1) return { sucursal: enCanton[0], motivo: `cantón ${r.claves.canton}`, nueva: false };
    if (!enCanton.length) return { sucursal: null, motivo: `sin sucursal registrada en ${r.claves.canton}`, nueva: true };
    const porNombre = enCanton.filter((s) => similitudNombres(nombre, tokensNombre(s.nombre, politica)) === 1);
    if (porNombre.length === 1) return { sucursal: porNombre[0], motivo: `cantón y nombre de sucursal`, nueva: false };
  }
  const porNombre = o.sucursales.filter((s) => nombre.length && similitudNombres(nombre, tokensNombre(s.nombre, politica)) === 1);
  if (porNombre.length === 1) return { sucursal: porNombre[0], motivo: "nombre de sucursal", nueva: false };
  if (o.sucursales.length === 1 && !r.claves.canton) return { sucursal: o.sucursales[0], motivo: "organización de una sola sucursal", nueva: false };
  return { sucursal: null, motivo: "sin datos para determinar la sucursal", nueva: false };
}

export function identificar(registros: readonly RegistroNormalizado[], orgs: readonly OrganizacionCatalogo[], politica: Politica): ResultadoIdentidad {
  const ix = indexar(orgs, politica);
  const porId = new Map(orgs.map((o) => [o.id, o]));
  const vinculos: Vinculo[] = [];
  const coincidencias = new Map<string, CoincidenciaPosible>();
  const asignacion: ResultadoIdentidad["asignacion"] = new Map();
  const sinAsignar: ResultadoIdentidad["sinAsignar"] = [];
  const nuevasSucursales = new Map<string, Candidato>();
  const libres: { registro: RegistroNormalizado; similares: Candidato["similares"] }[] = [];

  const coincidir = (entidades: string[], puntuacion: number, motivos: string[]) => {
    const ordenadas = [...new Set(entidades)].sort(porTexto);
    const id = `coinc:${corto(ordenadas.join("|"), 8)}`;
    const previa = coincidencias.get(id);
    coincidencias.set(id, { id, entidades: ordenadas, puntuacion: Math.max(puntuacion, previa?.puntuacion ?? 0),
      motivos: [...new Set([...(previa?.motivos ?? []), ...motivos])].sort(porTexto) });
  };

  for (const r of [...registros].sort((a, b) => porTexto(a.id, b.id))) {
    const fuertes = identificadoresFuertes(r, ix);
    let org: OrganizacionCatalogo | null = null;
    let confianza: Vinculo["confianza"] = "alta";
    let motivos: string[] = [];
    const similares: Candidato["similares"] = [];

    if (fuertes.size === 1) {
      const [[id, m]] = [...fuertes];
      org = porId.get(id)!;
      motivos = m;
    } else if (fuertes.size > 1) {
      // Lo que corresponde es revisar si el catálogo contiene un duplicado, no elegir una organización.
      coincidir([...fuertes.keys()], 1, [...fuertes].map(([o, m]) => `${r.id} comparte con ${o}: ${m.join(", ")}`));
    } else {
      const [mejor] = mejorNombre(r, orgs, ix);
      if (mejor && mejor.puntuacion >= politica.identidad.umbralNombreSimilar) {
        const choque = conflicto(r, mejor.org);
        if (mejor.puntuacion === 1 && !choque) {
          org = mejor.org;
          confianza = "media";
          motivos = ["nombre distintivo equivalente sin identificadores en conflicto"];
        } else {
          similares.push({ organizacionId: mejor.org.id, puntuacion: mejor.puntuacion,
            motivo: choque ? `nombre similar con ${choque}: se trata como organización distinta` : "nombre similar sin identificadores que lo confirmen" });
        }
      }
    }

    if (!org) {
      libres.push({ registro: r, similares });
      continue;
    }
    const destino = sucursalDe(r, org, politica);
    let sucursal = destino.sucursal?.id ?? null;
    if (destino.nueva) {
      const clave = `${org.slug}/${plano(r.claves.canton ?? "")}`;
      const id = `cand:suc:${clave.replace(/\s+/g, "-")}`;
      const previo = nuevasSucursales.get(id);
      nuevasSucursales.set(id, previo ? { ...previo, registros: [...previo.registros, r.id] } : {
        id, tipo: "sucursal", organizacionId: org.id, nombre: org.nombre, sucursal: r.sucursal ?? r.claves.canton,
        provincia: r.claves.provincia, canton: r.claves.canton, registros: [r.id], similares: [],
      });
      sucursal = id;
    }
    vinculos.push({ registro: r.id, fuenteId: r.fuenteId, nombreObservado: r.organizacion, organizacionId: org.id, sucursalId: sucursal,
      confianza, motivos: [...motivos, destino.motivo] });
    asignacion.set(r.id, { organizacion: org.id, sucursal });
    const deSucursal = [...new Set(r.observaciones.map((o) => o.campo).filter((c) => !esCampoOrganizacion(c)))];
    if (!sucursal && deSucursal.length) sinAsignar.push({ registro: r.id, motivo: destino.motivo, campos: deSucursal.sort(porTexto) });
  }

  // Registros sin vínculo: se agrupan entre sí con las mismas reglas, pero sin fusionar con el catálogo.
  const grupos: { registros: RegistroNormalizado[]; similares: Candidato["similares"] }[] = [];
  for (const libre of libres) {
    const r = libre.registro;
    const grupo = grupos.find((g) => g.registros.some((o) =>
      o.claves.telefonos.some((t) => r.claves.telefonos.includes(t)) ||
      o.claves.correos.some((c) => r.claves.correos.includes(c)) ||
      o.claves.dominios.some((d) => r.claves.dominios.includes(d)) ||
      o.claves.redes.some((x) => r.claves.redes.includes(x)) ||
      (similitudNombres(o.claves.nombre, r.claves.nombre) === 1 && (o.claves.canton ?? "") === (r.claves.canton ?? ""))));
    if (grupo) {
      grupo.registros.push(r);
      grupo.similares.push(...libre.similares);
    } else grupos.push({ registros: [r], similares: [...libre.similares] });
  }
  const candidatos: Candidato[] = grupos.map((g) => {
    const primero = g.registros[0];
    const canton = g.registros.map((r) => r.claves.canton).find(Boolean);
    const provincia = g.registros.map((r) => r.claves.provincia).find(Boolean);
    const id = `cand:org:${primero.claves.nombre.join("-") || corto(primero.organizacion, 6)}@${plano(canton ?? "sin-canton").replace(/\s+/g, "-")}`;
    const similares = [...new Map(g.similares.map((s) => [s.organizacionId, s])).values()].sort((a, b) => porTexto(a.organizacionId, b.organizacionId));
    for (const s of similares) if (!s.motivo.includes("distinta")) coincidir([id, s.organizacionId], s.puntuacion, [s.motivo]);
    for (const r of g.registros) asignacion.set(r.id, { organizacion: id, sucursal: id });
    return { id, tipo: "organizacion" as const, organizacionId: null, nombre: primero.organizacion, sucursal: primero.sucursal,
      provincia, canton, registros: g.registros.map((r) => r.id).sort(porTexto), similares };
  });

  // Duplicados dentro del propio catálogo.
  for (const [i, a] of orgs.entries()) {
    for (const b of orgs.slice(i + 1)) {
      const telefonos = a.sucursales.flatMap((s) => s.telefonos).filter((t) => b.sucursales.some((s) => s.telefonos.includes(t)));
      const dominios = a.dominios.filter((d) => b.dominios.includes(d));
      const nombre = Math.max(0, ...(ix.nombres.get(a.id) ?? []).flatMap((x) => (ix.nombres.get(b.id) ?? []).map((y) => similitudNombres(x, y))));
      const motivos = [...telefonos.map((t) => `teléfono compartido ${t}`), ...dominios.map((d) => `dominio compartido ${d}`)];
      if (nombre >= politica.identidad.umbralNombreSimilar) motivos.push(`nombres similares (${nombre})`);
      if (motivos.length) coincidir([a.id, b.id], Math.max(nombre, telefonos.length || dominios.length ? 1 : 0), motivos);
    }
  }

  return {
    vinculos: vinculos.sort((a, b) => porTexto(a.registro, b.registro)),
    candidatos: [...nuevasSucursales.values(), ...candidatos].sort((a, b) => porTexto(a.id, b.id)),
    coincidencias: [...coincidencias.values()].sort((a, b) => porTexto(a.id, b.id)),
    asignacion,
    sinAsignar: sinAsignar.sort((a, b) => porTexto(a.registro, b.registro)),
  };
}
