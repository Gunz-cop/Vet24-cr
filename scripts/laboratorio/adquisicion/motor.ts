// Orquestador de LAB-06.0. Cada etapa recibe datos y devuelve datos; la fecha de referencia se
// inyecta, de modo que la misma entrada produce siempre la misma salida.
import { adquirir, AlmacenMemoria, type AlmacenInstantaneas } from "./adquisicion.ts";
import type {
  Campo, CampoConsolidado, Decision, Documento, ElementoVigencia, IncidenciaNormalizacion, Observacion,
  OrganizacionCatalogo, Propuesta, ProveedorFuentes, PuertoCatalogo, RegistroNormalizado, ValorCatalogo,
} from "./contratos.ts";
import { contrastar, type ObservacionAsignada } from "./contraste.ts";
import { extractores } from "./extraccion/index.ts";
import { identificar, type ResultadoIdentidad } from "./identidad.ts";
import { esCampoOrganizacion, normalizarRegistro, tokensNombre } from "./normalizacion.ts";
import type { Politica } from "./politica.ts";
import { carenciasContrato, proyectar, type Proyeccion } from "./presentacion.ts";
import { generarPropuestas } from "./propuestas.ts";
import { revisar, type ResultadoRevision } from "./revision.ts";
import { corto, jsonEstable, plano, porTexto, sha256 } from "./texto.ts";
import { evaluarVigencia, resumenVigencia } from "./vigencia.ts";

export const versionMotor = "lab-06.0";

export interface OpcionesMotor {
  proveedores: readonly ProveedorFuentes[];
  catalogo: PuertoCatalogo;
  politica: Politica;
  fecha: string;
  almacen?: AlmacenInstantaneas;
  decisiones?: readonly Decision[];
}

export interface ResultadoMotor {
  meta: { motor: string; fecha: string; politica: string; catalogo: string; proveedores: string[]; extractores: string[] };
  adquisicion: {
    documentos: { fuente: string; tipo: string; archivo: string; hash: string; adquiridoEn: string; observadoEn: string; copiaDe: string | null; registros: number; reutilizado: boolean }[];
    nuevos: number;
    reutilizados: number;
  };
  normalizacion: { registros: number; observaciones: number; incidencias: IncidenciaNormalizacion[] };
  observaciones: Observacion[];
  identidad: Omit<ResultadoIdentidad, "asignacion">;
  contraste: { campos: CampoConsolidado[]; reemplazadas: { observacion: string; por: string }[] };
  vigencia: { resumen: ReturnType<typeof resumenVigencia>; cola: ElementoVigencia[] };
  propuestas: Propuesta[];
  revision: (Omit<ResultadoRevision, "aceptadas"> & { aceptadas: string[] }) | null;
  proyeccion: Proyeccion | null;
  carenciasContrato: Readonly<Partial<Record<Campo, string>>>;
}

export function ejecutar(o: OpcionesMotor): ResultadoMotor {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.fecha)) throw new Error("La fecha de referencia debe tener formato AAAA-MM-DD");
  const almacen = o.almacen ?? new AlmacenMemoria();

  // 1. Adquisición (con reutilización por huella).
  const documentos: Documento[] = adquirir(o.proveedores);
  const porHash = new Map(documentos.map((d) => [d.hash, d]));
  const informe: ResultadoMotor["adquisicion"]["documentos"] = [];
  const normalizados: RegistroNormalizado[] = [];
  const incidencias: IncidenciaNormalizacion[] = [];

  for (const doc of documentos) {
    const extractor = extractores[doc.fuente.tipo];
    // 2. Extracción.
    const previo = almacen.obtener(doc.hash, extractor.version);
    const registros = previo ?? extractor.extraer(doc);
    if (!previo) almacen.guardar(doc.hash, extractor.version, registros);
    informe.push({ fuente: doc.fuente.id, tipo: doc.fuente.tipo, archivo: doc.fuente.archivo, hash: doc.hash,
      adquiridoEn: doc.fuente.adquiridoEn, observadoEn: doc.fuente.observadoEn, copiaDe: doc.fuente.copiaDe ?? null,
      registros: registros.length, reutilizado: !!previo });
    // 3. Normalización.
    for (const r of registros) {
      const n = normalizarRegistro(r, { documento: doc, politica: o.politica });
      normalizados.push(n.registro);
      incidencias.push(...n.incidencias);
    }
  }

  // 4. Identificación.
  const orgs: readonly OrganizacionCatalogo[] = o.catalogo.organizaciones();
  const identidad = identificar(normalizados, orgs, o.politica);

  // Variantes del nombre comercial publicadas por una fuente vinculada por identificador fuerte.
  const porRegistro = new Map(normalizados.map((r) => [r.id, r]));
  for (const v of identidad.vinculos) {
    const org = orgs.find((x) => x.id === v.organizacionId)!;
    const sucursal = org.sucursales.find((s) => s.id === v.sucursalId);
    const conocidos = [org.nombre, ...org.alias].map(plano);
    const observado = plano(v.nombreObservado);
    const conSede = sucursal && tokensNombre(sucursal.nombre, o.politica).some((t) => observado.split(/[\s,.;-]+/).includes(t));
    if (v.confianza !== "alta" || conocidos.includes(observado) || conSede) continue;
    const r = porRegistro.get(v.registro)!;
    const base = r.observaciones[0];
    if (!base) continue;
    r.observaciones.push({ ...base, id: `obs:${corto(`${base.documentoHash}|${base.registroRef}|alias|${observado}`, 12)}`,
      campo: "organizacion.alias", afirmacion: "afirma", valor: v.nombreObservado, clave: observado,
      evidencia: `Nombre publicado por la fuente: ${v.nombreObservado}`, regla: "identidad.variante-nombre" });
  }

  const asignadas: ObservacionAsignada[] = normalizados.flatMap((r) => {
    const destino = identidad.asignacion.get(r.id);
    return r.observaciones.flatMap((obs) => {
      const entidad = esCampoOrganizacion(obs.campo) ? destino?.organizacion : destino?.sucursal;
      return entidad ? [{ ...obs, entidad }] : [];
    });
  });

  // 5-6. Contraste y contradicciones.
  const valoresCatalogo = new Map<string, Partial<Record<Campo, ValorCatalogo>>>();
  for (const org of orgs) {
    valoresCatalogo.set(org.id, org.valores);
    for (const s of org.sucursales) valoresCatalogo.set(s.id, s.valores);
  }
  const contraste = contrastar(asignadas, (entidad, campo) => valoresCatalogo.get(entidad)?.[campo] ?? null, o.politica);

  // 7. Vigencia.
  const vigencia = evaluarVigencia(orgs, contraste.campos, o.politica, o.fecha);

  // 8. Propuestas.
  const todas = new Map(normalizados.flatMap((r) => r.observaciones).map((x) => [x.id, x]));
  const propuestas = generarPropuestas({
    campos: contraste.campos, identidad, catalogo: orgs, observaciones: todas, documentos: porHash,
    vigencia, politica: o.politica, fecha: o.fecha,
  });

  // Revisión editorial simulada y adaptación al contrato de presentación.
  const revision = o.decisiones ? revisar(propuestas, o.decisiones) : null;
  const proyeccion = revision ? proyectar(o.catalogo.perfiles(), revision, o.politica) : null;

  const { asignacion: _asignacion, ...identidadExportable } = identidad;
  return {
    meta: {
      motor: versionMotor, fecha: o.fecha, politica: `v${o.politica.version}:${sha256(jsonEstable(o.politica)).slice(0, 12)}`,
      catalogo: o.catalogo.nombre, proveedores: o.proveedores.map((p) => p.nombre),
      extractores: Object.values(extractores).map((e) => e.version).sort(porTexto),
    },
    adquisicion: { documentos: informe, nuevos: informe.filter((d) => !d.reutilizado).length, reutilizados: informe.filter((d) => d.reutilizado).length },
    normalizacion: { registros: normalizados.length, observaciones: todas.size, incidencias: incidencias.sort((a, b) => porTexto(a.registro, b.registro) || porTexto(a.campo, b.campo)) },
    observaciones: [...todas.values()].sort((a, b) => porTexto(a.id, b.id)),
    identidad: identidadExportable,
    contraste,
    vigencia: { resumen: resumenVigencia(vigencia), cola: vigencia.filter((v) => v.estado !== "vigente") },
    propuestas,
    revision: revision ? { ...revision, aceptadas: revision.aceptadas.map((a) => a.propuesta.id).sort(porTexto) } : null,
    proyeccion,
    carenciasContrato,
  };
}
