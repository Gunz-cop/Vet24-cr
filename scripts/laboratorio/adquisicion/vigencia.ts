// Vigencia: edad de la última confirmación de cada campo según la política de su familia.
// Una observación nueva solo renueva un campo si viene de una fuente capaz de confirmar y repite el valor.
import type { Campo, CampoConsolidado, ElementoVigencia, EstadoVigencia, OrganizacionCatalogo, Prioridad, ValorCatalogo } from "./contratos.ts";
import { familia } from "./contratos.ts";
import type { Politica } from "./politica.ts";
import { diasEntre, porTexto } from "./texto.ts";

/** Campos que cada sucursal debería tener verificados. Los ausentes cuentan como «sin verificar». */
export const camposSeguidos: readonly Campo[] = [
  "ubicacion.provincia", "ubicacion.canton", "ubicacion.direccion", "contacto.telefono", "contacto.correo",
  "operacion.horario", "operacion.modalidad", "operacion.emergencias", "operacion.presenciaNocturna",
  "servicio.hospitalizacion", "servicio.cirugia", "servicio.exoticos",
];

export function prioridad(puntuacion: number, politica: Politica): Prioridad {
  return puntuacion >= politica.prioridad.altaDesde ? "alta" : puntuacion >= politica.prioridad.mediaDesde ? "media" : "baja";
}

function renovacion(c: CampoConsolidado | undefined, cat: ValorCatalogo): string | null {
  if (!c) return null;
  const iguales = c.valores.filter((v) => v.confirmable && v.afirmacion !== "menciona" &&
    (cat.lista ? cat.lista.includes(v.clave) : v.clave === cat.clave));
  return iguales.map((v) => v.ultimaConfirmacion!).sort(porTexto).at(-1) ?? null;
}

export function evaluarVigencia(
  orgs: readonly OrganizacionCatalogo[], consolidados: readonly CampoConsolidado[], politica: Politica, fecha: string,
): ElementoVigencia[] {
  const indice = new Map(consolidados.map((c) => [`${c.entidad}|${c.campo}`, c]));
  const elementos: ElementoVigencia[] = [];
  for (const o of orgs) {
    for (const s of o.sucursales) {
      for (const campo of camposSeguidos) {
        const cat = s.valores[campo];
        const { vigenteDias, revisarDesdeDias } = politica.vigencia[familia(campo)];
        let estado: EstadoVigencia;
        let ultima: string | null = null;
        if (!cat || cat.estado === "unknown" || cat.estado === "unconfirmed") {
          estado = "sin-verificar";
        } else {
          const renovada = renovacion(indice.get(`${s.id}|${campo}`), cat);
          ultima = cat.estado === "outdated" ? renovada : [cat.fecha, renovada].filter((x): x is string => !!x).sort(porTexto).at(-1) ?? null;
          const edad = ultima ? diasEntre(ultima, fecha) : null;
          estado = edad === null ? "desactualizada" : edad > vigenteDias ? "desactualizada" : edad >= revisarDesdeDias ? "proxima-revision" : "vigente";
        }
        const puntuacion = politica.prioridad.pesoFamilia[familia(campo)] * politica.prioridad.pesoEstado[estado];
        elementos.push({ entidad: s.id, campo, estado, edadDias: ultima ? diasEntre(ultima, fecha) : null,
          ultimaConfirmacion: ultima, limiteDias: vigenteDias, puntuacion });
      }
    }
  }
  return elementos.sort((a, b) => b.puntuacion - a.puntuacion || porTexto(a.entidad, b.entidad) || porTexto(a.campo, b.campo));
}

export function resumenVigencia(elementos: readonly ElementoVigencia[]) {
  const total: Record<EstadoVigencia, number> = { vigente: 0, "proxima-revision": 0, desactualizada: 0, "sin-verificar": 0 };
  for (const e of elementos) total[e.estado]++;
  return total;
}
