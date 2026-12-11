// Exportación: JSON estructurado con bytes estables y un resumen legible para el propietario.
import type { OrganizacionCatalogo, Prioridad, Propuesta, TipoPropuesta } from "./contratos.ts";
import type { ResultadoMotor } from "./motor.ts";
import { etiqueta } from "./propuestas.ts";
import { jsonEstable } from "./texto.ts";

export const exportarJson = (r: ResultadoMotor) => `${jsonEstable(r)}\n`;

export function nombresEntidades(r: ResultadoMotor, orgs: readonly OrganizacionCatalogo[]): Map<string, string> {
  const nombres = new Map<string, string>();
  for (const o of orgs) {
    nombres.set(o.id, o.nombre);
    for (const s of o.sucursales) nombres.set(s.id, `${o.nombre} · ${s.nombre}`);
  }
  for (const c of r.identidad.candidatos) {
    nombres.set(c.id, c.tipo === "organizacion" ? `${c.nombre} (nueva)` : `${c.nombre} · ${c.sucursal ?? c.canton} (nueva sede)`);
  }
  return nombres;
}

const estadosVigencia = { vigente: "vigente", "proxima-revision": "próxima revisión", desactualizada: "desactualizado", "sin-verificar": "sin verificar" } as const;

const titulos: Record<TipoPropuesta, string> = {
  "nueva-organizacion": "Nueva organización", "nueva-sucursal": "Nueva sucursal", "actualizacion-horario": "Actualización de horario",
  "actualizacion-contacto": "Actualización de contacto", "actualizacion-direccion": "Actualización de dirección",
  "incorporacion-servicio": "Incorporación de servicio", "actualizacion-servicio": "Actualización de servicio",
  "pendiente-confirmar": "Pendiente de confirmar", contradiccion: "Contradicción", "posible-duplicidad": "Posible duplicidad",
  "informacion-desactualizada": "Información desactualizada",
};

export function resumen(r: ResultadoMotor, orgs: readonly OrganizacionCatalogo[]): string {
  const nombres = nombresEntidades(r, orgs);
  const nombre = (id: string) => id.split(" ~ ").map((x) => nombres.get(x) ?? x).join(" ~ ");
  const contar = <T extends string>(lista: readonly T[]) => lista.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map<T, number>());
  const porPrioridad = contar(r.propuestas.map((p) => p.prioridad));
  const porTipo = contar(r.propuestas.map((p) => p.tipo));
  const tiposFuente = new Set(r.adquisicion.documentos.map((d) => d.tipo));
  const linea = (p: Propuesta) => {
    const campo = p.campo ? ` — ${etiqueta(p.campo)}` : "";
    return `  [${titulos[p.tipo]}] ${nombre(p.entidad)}${campo}\n      ${p.motivo}\n      Evidencia: ${p.procedencia.length} observación(es) · id ${p.id}`;
  };
  const v = r.vigencia.resumen;
  const sucursales = orgs.reduce((n, o) => n + o.sucursales.length, 0);
  const s: string[] = [
    "Vet24CR · LAB-06.0 · Motor experimental de adquisición y normalización",
    `Fecha de referencia: ${r.meta.fecha} · Política ${r.meta.politica} · Solo fuentes sintéticas locales`,
    "",
    "ADQUISICIÓN",
    `  ${r.adquisicion.documentos.length} documentos de ${tiposFuente.size} tipos de fuente (${r.adquisicion.nuevos} procesados, ${r.adquisicion.reutilizados} reutilizados)`,
    `  ${r.normalizacion.registros} registros · ${r.normalizacion.observaciones} observaciones · ${r.normalizacion.incidencias.length} incidencias de normalización`,
    "",
    "IDENTIFICACIÓN (sin fusiones automáticas)",
    `  ${r.identidad.vinculos.length} registros vinculados al catálogo (${r.identidad.vinculos.filter((x) => x.confianza === "alta").length} por identificador fuerte, ${r.identidad.vinculos.filter((x) => x.confianza === "media").length} por nombre equivalente)`,
    `  Organizaciones candidatas: ${r.identidad.candidatos.filter((c) => c.tipo === "organizacion").length} · sucursales candidatas: ${r.identidad.candidatos.filter((c) => c.tipo === "sucursal").length}`,
    `  Posibles duplicidades para revisión humana: ${r.identidad.coincidencias.length}`,
    `  ${r.identidad.sinAsignar.length} registros con datos de sucursal sin sucursal determinable`,
    "",
    `PROPUESTAS: ${r.propuestas.length} (alta ${porPrioridad.get("alta") ?? 0} · media ${porPrioridad.get("media") ?? 0} · baja ${porPrioridad.get("baja") ?? 0}). Ninguna se aplica al catálogo.`,
    ...[...porTipo].sort(([a], [b]) => (a < b ? -1 : 1)).map(([t, n]) => `  ${titulos[t]}: ${n}`),
    "",
    ...(["alta", "media"] as Prioridad[]).flatMap((prio) => {
      const lista = r.propuestas.filter((p) => p.prioridad === prio && p.tipo !== "informacion-desactualizada");
      return lista.length ? [`PRIORIDAD ${prio.toUpperCase()}`, ...lista.map(linea), ""] : [];
    }),
    ...(() => {
      const lista = r.propuestas.filter((p) => p.prioridad === "baja");
      return lista.length ? ["PRIORIDAD BAJA", ...lista.map((p) => `  [${titulos[p.tipo]}] ${nombre(p.entidad)}${p.campo ? ` — ${etiqueta(p.campo)}` : ""}`), ""] : [];
    })(),
    `VIGENCIA DEL CATÁLOGO (${sucursales} sucursales, campos seguidos por sucursal)`,
    `  vigente ${v.vigente} · próxima revisión ${v["proxima-revision"]} · desactualizado ${v.desactualizada} · sin verificar ${v["sin-verificar"]}`,
    `  Sucursales con información desactualizada: ${r.propuestas.filter((p) => p.tipo === "informacion-desactualizada").map((p) => nombre(p.entidad)).join("; ") || "ninguna"}`,
    "  Primeros elementos de la cola de revisión:",
    ...r.vigencia.cola.slice(0, 8).map((x) => `    ${nombre(x.entidad)} — ${etiqueta(x.campo)}: ${estadosVigencia[x.estado]}${x.edadDias !== null ? ` (${x.edadDias} días)` : ""}`),
    "",
  ];
  if (r.revision && r.proyeccion) {
    s.push("REVISIÓN EDITORIAL SIMULADA",
      `  aceptadas ${r.revision.aceptadas.length} · rechazadas ${r.revision.rechazadas.length} · aplazadas ${r.revision.aplazadas.length} · pendientes ${r.revision.pendientes.length}${r.revision.errores.length ? ` · errores ${r.revision.errores.length}` : ""}`,
      `  Proyección en memoria: ${r.proyeccion.aplicadas.length} cambio(s) sobre una copia de las fichas; ${r.proyeccion.sinRepresentacion.length} sin representación en el contrato de presentación.`,
      ...r.proyeccion.sinRepresentacion.map((x) => `    ${x.propuesta}: ${x.motivo}`), "");
  }
  s.push("Ninguna ficha real se modificó. H-11 abierta · authorization: not_granted.");
  return `${s.join("\n")}\n`;
}
