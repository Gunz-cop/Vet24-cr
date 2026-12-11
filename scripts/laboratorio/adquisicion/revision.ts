// Revisión editorial simulada: valida un archivo de decisiones contra las propuestas.
// Las decisiones nunca se escriben en el catálogo; solo alimentan una proyección en memoria.
import type { Decision, Propuesta } from "./contratos.ts";
import { porTexto } from "./texto.ts";

export interface ResultadoRevision {
  aceptadas: { propuesta: Propuesta; opcion: number | null; nota: string }[];
  rechazadas: string[];
  aplazadas: string[];
  pendientes: string[];
  errores: string[];
}

export function revisar(propuestas: readonly Propuesta[], decisiones: readonly Decision[]): ResultadoRevision {
  const porId = new Map(propuestas.map((p) => [p.id, p]));
  const r: ResultadoRevision = { aceptadas: [], rechazadas: [], aplazadas: [], pendientes: [], errores: [] };
  const decididas = new Set<string>();
  for (const d of decisiones) {
    const p = porId.get(d.propuesta);
    if (!p) { r.errores.push(`Decisión sobre una propuesta inexistente: ${d.propuesta}`); continue; }
    if (decididas.has(d.propuesta)) { r.errores.push(`Decisión duplicada: ${d.propuesta}`); continue; }
    decididas.add(d.propuesta);
    if (d.decision === "rechazar") r.rechazadas.push(p.id);
    else if (d.decision === "aplazar") r.aplazadas.push(p.id);
    else if (d.decision === "aceptar") {
      if (p.tipo === "contradiccion" && (d.opcion === undefined || !p.opciones[d.opcion])) {
        r.errores.push(`${p.id}: una contradicción se acepta eligiendo una opción existente`);
        continue;
      }
      r.aceptadas.push({ propuesta: p, opcion: p.tipo === "contradiccion" ? d.opcion! : null, nota: d.nota ?? "" });
    } else r.errores.push(`${d.propuesta}: decisión desconocida`);
  }
  r.pendientes = propuestas.filter((p) => !decididas.has(p.id)).map((p) => p.id).sort(porTexto);
  return r;
}
