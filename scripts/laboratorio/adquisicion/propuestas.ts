// Generación de propuestas. Ninguna propuesta modifica el catálogo: todas quedan «pendiente» y
// explican su motivo y su procedencia. La información contradictoria se convierte en propuesta de
// revisión; una negativa solo se propone con una fuente capaz de negar.
import type {
  Campo, CampoConsolidado, Candidato, Documento, ElementoVigencia, EstadoFicha, Observacion, Opcion,
  OrganizacionCatalogo, Prioridad, Procedencia, Propuesta, TipoPropuesta, ValorCatalogo, ValorConsolidado,
} from "./contratos.ts";
import { camposMultiples, familia } from "./contratos.ts";
import { compatibles } from "./contraste.ts";
import type { ResultadoIdentidad } from "./identidad.ts";
import type { Politica } from "./politica.ts";
import { corto, jsonEstable, porTexto } from "./texto.ts";
import { prioridad } from "./vigencia.ts";

export interface EntradaPropuestas {
  campos: readonly CampoConsolidado[];
  identidad: ResultadoIdentidad;
  catalogo: readonly OrganizacionCatalogo[];
  observaciones: ReadonlyMap<string, Observacion>;
  documentos: ReadonlyMap<string, Documento>;
  vigencia: readonly ElementoVigencia[];
  politica: Politica;
  fecha: string;
}

const etiquetas: Partial<Record<Campo, string>> = {
  "organizacion.alias": "nombre alternativo", "contacto.telefono": "teléfono", "contacto.whatsapp": "WhatsApp",
  "contacto.correo": "correo", "contacto.web": "sitio web", "contacto.facebook": "Facebook", "contacto.instagram": "Instagram",
  "ubicacion.provincia": "provincia", "ubicacion.canton": "cantón", "ubicacion.distrito": "distrito", "ubicacion.direccion": "dirección",
  "ubicacion.coordenadas": "coordenadas", "servicio.hospitalizacion": "hospitalización", "servicio.cirugia": "cirugía",
  "servicio.cuidadosIntensivos": "cuidados intensivos", "servicio.exoticos": "atención de animales exóticos",
  "servicio.imagenes": "diagnóstico por imágenes", "servicio.laboratorio": "laboratorio clínico", "servicio.otros": "otros servicios",
  "operacion.horario": "horario semanal", "operacion.modalidad": "modalidad de atención", "operacion.atencion24h": "atención 24/7 presencial",
  "operacion.bajoLlamada": "atención bajo llamada", "operacion.emergencias": "atención de emergencias",
  "operacion.presenciaNocturna": "presencia veterinaria nocturna", "operacion.excepcion": "excepción temporal",
  "operacion.horarioEspecial": "horario especial", "operacion.horarioExtendido": "horario extendido",
};
export const etiqueta = (campo: Campo) => etiquetas[campo] ?? campo.split(".")[1].replace(/([A-Z])/g, " $1").toLowerCase();

function tipoActualizacion(campo: Campo, valor: ValorConsolidado, actual: ValorCatalogo | null): TipoPropuesta {
  const f = familia(campo);
  if (f === "contacto") return "actualizacion-contacto";
  if (f === "ubicacion") return "actualizacion-direccion";
  if (f === "identidad") return "pendiente-confirmar";
  if (f === "servicio" || campo === "operacion.emergencias" || campo === "operacion.presenciaNocturna") {
    return valor.afirmacion === "afirma" && (!actual || actual.estado !== "not-offered") && campo !== "servicio.otros"
      ? "incorporacion-servicio" : "actualizacion-servicio";
  }
  return "actualizacion-horario";
}

function estadoDe(v: ValorConsolidado): EstadoFicha {
  if (v.afirmacion === "niega") return v.confirmable ? "not-offered" : "unconfirmed";
  return v.afirmacion === "afirma" && v.confirmable ? "confirmed" : "unconfirmed";
}

export function describir(v: { valor: unknown; afirmacion?: string }): string {
  const x = v.valor as Record<string, unknown> | boolean | string | null;
  if (v.afirmacion === "niega" || x === false) return "no (negativa expresa)";
  if (x === null) return "mención ambigua";
  if (x === true) return "sí";
  if (Array.isArray(x)) return ["L", "K", "M", "J", "V", "S", "D"].map((d, i) => `${d} ${x[i]}`).join(" · ");
  if (typeof x !== "object") return String(x);
  const o = x as Record<string, unknown>;
  if ("desde" in o) return `${o.tipo === "cierre" ? "cierre" : "horario temporal"} del ${o.desde} al ${o.hasta}`;
  if ("fecha" in o) return `${o.fecha}: ${o.horario}`;
  if ("lat" in o) return `${o.lat}, ${o.lng}`;
  return jsonEstable(o, 0);
}

export function generarPropuestas(e: EntradaPropuestas): Propuesta[] {
  const { politica } = e;
  const propuestas: Propuesta[] = [];
  const archivo = (hash: string) => e.documentos.get(hash)?.fuente.archivo ?? "";
  const procedencia = (ids: readonly string[]): Procedencia[] => ids.map((id) => {
    const o = e.observaciones.get(id)!;
    return { observacion: o.id, fuente: o.fuenteId, tipoFuente: o.tipoFuente, documento: o.documentoHash, archivo: archivo(o.documentoHash),
      observadoEn: o.observadoEn, adquiridoEn: o.adquiridoEn, regla: o.regla, evidencia: o.evidencia };
  }).sort((a, b) => porTexto(a.observadoEn, b.observadoEn) || porTexto(a.observacion, b.observacion));
  const opcion = (v: ValorConsolidado): Opcion => ({ valor: v.valor, afirmacion: v.afirmacion, origenes: v.origenes, confirmable: v.confirmable, procedencia: v.observaciones });
  const fuentesDe = (v: ValorConsolidado) => [...new Set(v.observaciones.map((id) => e.observaciones.get(id)!.tipoFuente))].sort(porTexto).join(", ");
  const publicaciones = (v: ValorConsolidado) => v.observaciones.length > v.origenes
    ? `${v.observaciones.length} publicaciones de ${v.origenes} origen(es) independiente(s): las demás reproducen la misma fuente`
    : `${v.origenes} origen(es) independiente(s)`;
  const nivel = (campo: Campo, extra = 0): Prioridad => prioridad(politica.prioridad.pesoFamilia[familia(campo)] * 2 + extra, politica);

  const anadir = (p: Omit<Propuesta, "id" | "estado">) => {
    // El id depende del contenido, no de la redacción: un archivo de decisiones sobrevive a cambios de texto.
    const semantico = p.detalle ? { ...p.detalle, campos: Array.isArray(p.detalle.campos) ? p.detalle.campos : undefined } : null;
    const id = `${p.tipo}:${p.entidad}:${p.campo ?? "-"}:${corto(jsonEstable({ p: p.propuesto, o: p.opciones.map((o) => o.valor), d: semantico }), 8)}`;
    propuestas.push({ ...p, id, estado: "pendiente" });
  };

  const candidatos = new Map(e.identidad.candidatos.map((c) => [c.id, c]));
  const porEntidad = new Map<string, CampoConsolidado[]>();
  for (const c of e.campos) porEntidad.set(c.entidad, [...(porEntidad.get(c.entidad) ?? []), c]);

  // ── Entidades nuevas: una propuesta por organización o sucursal candidata ──
  for (const cand of [...candidatos.values()]) propuestaCandidato(cand);

  function propuestaCandidato(cand: Candidato) {
    const campos = porEntidad.get(cand.id) ?? [];
    const ids = campos.flatMap((c) => c.valores.flatMap((v) => v.observaciones));
    const resumen = Object.fromEntries(campos.map((c) => [c.campo, c.contradiccion
      ? { estado: "contradictorio", opciones: c.valores.map((v) => describir(v)) }
      : { estado: estadoDe(mejor(c)), valor: describir(mejor(c)), origenes: mejor(c).origenes }]));
    const confirmada = campos.some((c) => c.valores.some((v) => v.confirmable && v.afirmacion === "afirma"));
    const similares = cand.similares.map((s) => `${s.organizacionId} (${s.puntuacion}): ${s.motivo}`);
    const tipo = cand.tipo === "organizacion" ? "nueva-organizacion" : "nueva-sucursal";
    anadir({
      tipo, entidad: cand.id, campo: null,
      prioridad: campos.some((c) => familia(c.campo) === "disponibilidad") ? "alta" : "media",
      motivo: `${cand.tipo === "organizacion" ? `«${cand.nombre}» no coincide con ninguna organización del catálogo`
        : `${cand.nombre} anuncia o registra una sede en ${cand.canton ?? "una ubicación"} sin sucursal registrada`}. ` +
        `${cand.registros.length} registro(s) de ${new Set(ids.map((id) => e.observaciones.get(id)!.fuenteId)).size} fuente(s). ` +
        (confirmada ? "Algún dato procede de una fuente capaz de confirmar; requiere revisión antes de incorporarse."
          : "Ninguna fuente capaz de confirmar respalda su existencia: todo queda «No confirmado».") +
        (similares.length ? ` Nombres parecidos en el catálogo: ${similares.join("; ")}.` : ""),
      actual: null, propuesto: null, opciones: [], procedencia: procedencia(ids),
      detalle: { organizacion: cand.organizacionId, nombre: cand.nombre, sucursal: cand.sucursal ?? null,
        provincia: cand.provincia ?? null, canton: cand.canton ?? null, registros: cand.registros, campos: resumen },
    });
  }

  function mejor(c: CampoConsolidado): ValorConsolidado {
    return [...c.valores].sort((a, b) => Number(b.afirmacion !== "menciona") - Number(a.afirmacion !== "menciona")
      || Number(b.confirmable) - Number(a.confirmable)
      || conocidos(b) - conocidos(a) || b.origenes - a.origenes || porTexto(a.clave, b.clave))[0];
  }
  function conocidos(v: ValorConsolidado) {
    return Array.isArray(v.valor) ? (v.valor as string[]).filter((d) => d !== "Por confirmar").length : 0;
  }

  // ── Entidades del catálogo: campo a campo ──
  for (const c of e.campos) {
    if (candidatos.has(c.entidad)) continue;
    const actual = c.catalogo;
    const firmes = c.valores.filter((v) => v.afirmacion !== "menciona");
    const menciones = c.valores.filter((v) => v.afirmacion === "menciona");

    if (c.contradiccion) {
      anadir({ tipo: "contradiccion", entidad: c.entidad, campo: c.campo, prioridad: nivel(c.campo, 4),
        motivo: `Las fuentes discrepan sobre ${etiqueta(c.campo)}: ${firmes.map((v) => `«${describir(v)}» (${fuentesDe(v)}, ${v.ultimaObservacion})`).join(" frente a ")}. ` +
          "No se elige la fuente más reciente ni la mayoritaria; el catálogo no cambia hasta la revisión.",
        actual, propuesto: null, opciones: c.valores.map(opcion), procedencia: procedencia(c.valores.flatMap((v) => v.observaciones)) });
      continue;
    }

    if (camposMultiples.includes(c.campo)) {
      for (const v of firmes) {
        if (v.afirmacion !== "afirma" || actual?.lista?.includes(v.clave) || actual?.clave === v.clave) continue;
        if (c.campo === "operacion.excepcion" && typeof v.valor === "object" && v.valor && "hasta" in v.valor && v.valor.hasta < e.fecha) continue;
        const confirmable = v.confirmable;
        anadir({ tipo: confirmable ? (familia(c.campo) === "identidad" ? "pendiente-confirmar" : tipoActualizacion(c.campo, v, actual)) : "pendiente-confirmar",
          entidad: c.entidad, campo: c.campo, prioridad: c.campo === "operacion.excepcion" ? "alta" : nivel(c.campo, confirmable ? 0 : -2),
          motivo: `Nuevo valor de ${etiqueta(c.campo)}: «${describir(v)}» (${fuentesDe(v)}). ` +
            (confirmable ? "Procede de una fuente capaz de confirmar." : "Ninguna fuente capaz de confirmar lo respalda todavía.") +
            (c.campo === "operacion.excepcion" ? " Es temporal: no sustituye el horario semanal." : ""),
          actual, propuesto: { estado: estadoDe(v), valor: v.valor }, opciones: [opcion(v)], procedencia: procedencia(v.observaciones) });
      }
      continue;
    }

    if (!firmes.length) {
      if (actual && (actual.estado === "confirmed" || actual.estado === "not-offered")) continue;
      anadir({ tipo: "pendiente-confirmar", entidad: c.entidad, campo: c.campo, prioridad: nivel(c.campo, 2),
        motivo: `Solo hay referencias ambiguas a ${etiqueta(c.campo)} (${menciones.map(fuentesDe).join("; ")}). ` +
          (c.campo === "operacion.atencion24h" ? "Una mención de 24 horas o de emergencias no acredita atención 24/7 presencial. " : "") +
          "Se mantiene como no confirmado y requiere verificación directa.",
        actual, propuesto: { estado: "unconfirmed", valor: null }, opciones: menciones.map(opcion), procedencia: procedencia(menciones.flatMap((v) => v.observaciones)) });
      continue;
    }

    const v = mejor({ ...c, valores: firmes });
    const igual = actual && (actual.clave === v.clave || (actual.estado === "confirmed" && compatibles(c.campo, actual, v)));
    const positivoCatalogo = actual && (actual.estado === "confirmed" || actual.estado === "not-offered");
    const ambiguas = menciones.reduce((n, m) => n + m.observaciones.length, 0);
    const contexto = ambiguas ? [`además hay ${ambiguas} mención(es) ambigua(s) de ${menciones.map(fuentesDe).join(", ")}`] : [];

    if (igual) {
      if (actual!.estado === "confirmed" || actual!.estado === "not-offered" || !v.confirmable) continue;
      anadir({ tipo: tipoActualizacion(c.campo, v, actual), entidad: c.entidad, campo: c.campo, prioridad: nivel(c.campo),
        motivo: `Una fuente capaz de confirmar (${fuentesDe(v)}) respalda ${etiqueta(c.campo)}, que figura como «${actual!.estado}».`,
        actual, propuesto: { estado: estadoDe(v), valor: v.valor }, opciones: [opcion(v)], procedencia: procedencia(v.observaciones) });
      continue;
    }

    if (!v.confirmable && positivoCatalogo) {
      anadir({ tipo: "contradiccion", entidad: c.entidad, campo: c.campo, prioridad: nivel(c.campo, 3),
        motivo: `${fuentesDe(v)} indica «${describir(v)}» para ${etiqueta(c.campo)}, pero el catálogo registra «${describir({ valor: actual!.valor, afirmacion: actual!.estado === "not-offered" ? "niega" : "afirma" })}» (${actual!.fuente}). ` +
          `${publicaciones(v)}; ninguna fuente capaz de confirmar. No se modifica la ficha.`,
        actual, propuesto: null, opciones: [opcion(v)], procedencia: procedencia(v.observaciones) });
      continue;
    }

    if (!v.confirmable) {
      const corroborado = v.origenes >= politica.confirmacion.origenesParaPrioridadAlta;
      anadir({ tipo: "pendiente-confirmar", entidad: c.entidad, campo: c.campo, prioridad: nivel(c.campo, corroborado ? 2 : 0),
        motivo: `${fuentesDe(v)} ${v.afirmacion === "niega" ? "sugiere que no se ofrece" : "indica"} ${etiqueta(c.campo)}${v.valor !== null && v.afirmacion !== "niega" ? `: «${describir(v)}»` : ""}. ` +
          (v.afirmacion === "niega" ? "Esa fuente no puede acreditar una negativa: no se registra «No ofrecido». " : "") +
          `${publicaciones(v)}${corroborado ? "; corroborado, pero sigue sin fuente capaz de confirmar" : ""}.` +
          (contexto.length ? ` (${contexto.join("; ")})` : ""),
        actual, propuesto: { estado: "unconfirmed", valor: v.afirmacion === "niega" ? null : v.valor }, opciones: [opcion(v)],
        procedencia: procedencia(v.observaciones) });
      continue;
    }

    anadir({ tipo: tipoActualizacion(c.campo, v, actual), entidad: c.entidad, campo: c.campo, prioridad: nivel(c.campo, 1),
      motivo: `${fuentesDe(v)} ${v.afirmacion === "niega" ? "declara expresamente que no se ofrece" : "declara"} ${etiqueta(c.campo)}` +
        `${v.valor !== null && v.afirmacion !== "niega" ? `: «${describir(v)}»` : ""}` +
        `${actual ? `; el catálogo registra «${describir({ valor: actual.valor, afirmacion: actual.estado === "not-offered" ? "niega" : "afirma" })}» (${actual.estado}, ${actual.fuente})` : "; el catálogo no tiene este dato"}.` +
        (contexto.length ? ` ${contexto.join("; ")}.` : ""),
      actual, propuesto: { estado: estadoDe(v), valor: v.afirmacion === "niega" ? null : v.valor }, opciones: [opcion(v)],
      procedencia: procedencia(v.observaciones) });
  }

  // ── Posibles duplicidades ──
  for (const coinc of e.identidad.coincidencias) {
    const registros = coinc.entidades.flatMap((id) => candidatos.get(id)?.registros ?? []);
    const ids = [...e.observaciones.values()].filter((o) => registros.includes(`${o.fuenteId}#${o.registroRef}`)).map((o) => o.id);
    anadir({ tipo: "posible-duplicidad", entidad: coinc.entidades.join(" ~ "), campo: null, prioridad: "media",
      motivo: `Posible coincidencia (${coinc.puntuacion}): ${coinc.motivos.join("; ")}. No se fusiona: decidir si es la misma organización o sucursal.`,
      actual: null, propuesto: null, opciones: [], procedencia: procedencia(ids), detalle: { entidades: coinc.entidades, puntuacion: coinc.puntuacion } });
  }

  // ── Información desactualizada: una propuesta por sucursal ──
  const vencidos = new Map<string, ElementoVigencia[]>();
  for (const x of e.vigencia) if (x.estado === "desactualizada") vencidos.set(x.entidad, [...(vencidos.get(x.entidad) ?? []), x]);
  for (const [entidad, lista] of [...vencidos].sort(([a], [b]) => porTexto(a, b))) {
    const puntuacion = Math.max(...lista.map((x) => x.puntuacion));
    anadir({ tipo: "informacion-desactualizada", entidad, campo: null, prioridad: prioridad(puntuacion, politica),
      motivo: `${lista.length} campo(s) superan su plazo de vigencia o ya figuran como desactualizados: ` +
        `${lista.map((x) => `${etiqueta(x.campo)} (${x.ultimaConfirmacion ? `${x.edadDias} días; límite ${x.limiteDias}` : "sin confirmación vigente"})`).join(", ")}.`,
      actual: null, propuesto: { estado: "outdated", valor: null }, opciones: [], procedencia: [],
      detalle: { campos: lista.map((x) => x.campo) } });
  }

  const orden: Record<Prioridad, number> = { alta: 0, media: 1, baja: 2 };
  return propuestas.sort((a, b) => orden[a.prioridad] - orden[b.prioridad] || porTexto(a.id, b.id));
}
