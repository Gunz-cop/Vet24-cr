// Reglas deterministas para texto libre. Cada coincidencia conserva la oración como evidencia.
// Principios: una mención a emergencias no implica 24/7; «24 horas» condicionado a una llamada es
// atención bajo llamada; la falta de una mención no es una negativa.
import { hourStringTo24, formatMinutesToHHMM } from "../../../../src/lib/schedule.ts";
import type { CampoExtraido, Campo } from "../contratos.ts";
import { fechaIso, mes, oraciones, plano } from "../texto.ts";

const servicios: [Campo, RegExp][] = [
  ["servicio.hospitalizacion", /hospitalizacion|internamiento/],
  ["servicio.cirugia", /cirugia|quirofano|quirurgic/],
  ["servicio.cuidadosIntensivos", /cuidados intensivos|\buci\b|terapia intensiva/],
  ["servicio.exoticos", /exotico|aves y reptiles|reptiles|animales no convencionales/],
  ["servicio.imagenes", /rayos x|radiografia|ecografia|ultrasonido|diagnostico por imagen|tomografia/],
  ["servicio.laboratorio", /laboratorio clinico|laboratorio propio|examenes de sangre|hemograma|pruebas de laboratorio/],
];

const condicionLlamada = /bajo llamada|llamar antes|llamenos antes|llame antes|previa llamada|llamada previa|guardia telefonica|devuelve la llamada|devolvemos la llamada|coordinar por telefono|disponibilidad telefonica/;
const veinticuatro = /24\s*\/\s*7|24 horas|\b24 ?h\b/;
const presencial24 = /abiert[oa]s? (las )?24|atencion presencial (las )?24|24 horas (todos los dias|los 7 dias|los siete dias)|24\/7 (presencial|en sitio|en la clinica)|siempre abiert/;
const emergencia = /emergencia|urgencia/;
const verboAtencion = /atendemos|atiende|recibimos|recibe|servicio de (emergencia|urgencia)|atencion de (emergencia|urgencia)|(emergencias|urgencias) (dentro|durante|en horario)/;
const futuro = /proximamente|pronto|estamos por|planeamos|en el futuro|contara con|tendra|abriremos|abrira/;
const cierreReportado = /estaba cerrad|no (me )?atendieron|nadie atendio|no abrieron|no habia nadie/;

/** Negativa expresa dentro de la misma cláusula, antes de la palabra clave. */
function negado(texto: string, indice: number): boolean {
  const inicio = Math.max(texto.lastIndexOf(",", indice), texto.lastIndexOf(";", indice), texto.lastIndexOf(":", indice), 0);
  return /\b(no|ya no|sin|tampoco)\b/.test(texto.slice(inicio, indice));
}

export interface OpcionesTexto { observadoEn?: string; regla?: string }

export function reglasTexto(texto: string, opciones: OpcionesTexto = {}): CampoExtraido[] {
  const salida: CampoExtraido[] = [];
  const prefijo = opciones.regla ?? "texto";
  const anadir = (campo: Campo, afirmacion: CampoExtraido["afirmacion"], valor: unknown, evidencia: string, regla: string) =>
    salida.push({ campo, afirmacion, valor, evidencia, regla: `${prefijo}.${regla}`, observadoEn: opciones.observadoEn });

  for (const oracion of oraciones(texto)) {
    const p = plano(oracion);
    const esFuturo = futuro.test(p);

    for (const [campo, patron] of servicios) {
      const m = patron.exec(p);
      if (!m) continue;
      if (negado(p, m.index)) anadir(campo, "niega", null, oracion, "servicio-negado");
      else anadir(campo, esFuturo ? "menciona" : "afirma", null, oracion, esFuturo ? "servicio-futuro" : "servicio");
    }

    const m24 = veinticuatro.exec(p);
    const mEmergencia = emergencia.exec(p);
    if (condicionLlamada.test(p)) {
      anadir("operacion.bajoLlamada", "afirma", null, oracion, "bajo-llamada");
      if (mEmergencia) anadir("operacion.emergencias", "afirma", null, oracion, "emergencias-bajo-llamada");
      if (m24) anadir("operacion.atencion24h", "menciona", null, oracion, "24h-condicionado-a-llamada");
    } else if (m24 && !negado(p, m24.index)) {
      if (presencial24.test(p)) {
        anadir("operacion.atencion24h", "afirma", null, oracion, "24h-presencial-explicito");
        if (mEmergencia) anadir("operacion.emergencias", "afirma", null, oracion, "emergencias");
      } else if (mEmergencia) {
        anadir("operacion.emergencias", "afirma", null, oracion, "emergencias");
        anadir("operacion.atencion24h", "menciona", null, oracion, "24h-ambiguo-emergencias");
      } else {
        anadir("operacion.atencion24h", "menciona", null, oracion, "24h-ambiguo");
      }
    } else if (mEmergencia) {
      if (negado(p, mEmergencia.index)) anadir("operacion.emergencias", "niega", null, oracion, "emergencias-negadas");
      else anadir("operacion.emergencias", verboAtencion.test(p) ? "afirma" : "menciona", null, oracion,
        verboAtencion.test(p) ? "emergencias" : "emergencias-mencion");
    }

    if (/(no hay|sin) (personal )?(medico )?veterinari[oa]s?[^.]*(noche|nocturn|madrugada)/.test(p)) {
      anadir("operacion.presenciaNocturna", "niega", null, oracion, "presencia-nocturna-negada");
    } else if (/veterinari[oa]s? (de planta|presente|en sitio|en la clinica)[^.]*(noche|nocturn|madrugada)|(personal|presencia|medico) veterinari[oa] nocturn/.test(p)) {
      anadir("operacion.presenciaNocturna", "afirma", null, oracion, "presencia-nocturna");
    }
    if (/horario extendido/.test(p) && !esFuturo) anadir("operacion.horarioExtendido", "afirma", null, oracion, "horario-extendido");
    if (/(solo|unicamente) (atendemos |atiende |atencion )?con cita|consulta (solo|unicamente) con cita/.test(p)) {
      anadir("operacion.modalidad", "afirma", "appointment", oracion, "solo-con-cita");
    }
    if (cierreReportado.test(p)) anadir("operacion.atencion24h", "niega", null, oracion, "cierre-reportado");

    const horario = /horarios?(?: de atencion)?\s*:\s*(.+)$/.exec(p);
    if (horario) anadir("operacion.horario", esFuturo ? "menciona" : "afirma", horario[1].replace(/\.$/, ""), oracion, "horario-declarado");

    for (const t of oracion.matchAll(/(?:\+?506[\s-]?)?\b\d{4}[\s-]?\d{4}\b/g)) {
      anadir(/whats ?app/i.test(oracion) ? "contacto.whatsapp" : "contacto.telefono", "afirma", t[0], oracion, "telefono");
    }
    for (const c of oracion.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) anadir("contacto.correo", "afirma", c[0], oracion, "correo");

    salida.push(...excepciones(oracion, opciones, prefijo));
  }
  return salida;
}

/** Cierres temporales y horarios especiales con fecha. El año se toma de la fecha de observación. */
function excepciones(oracion: string, opciones: OpcionesTexto, prefijo: string): CampoExtraido[] {
  const p = plano(oracion);
  const base = opciones.observadoEn ?? "1970-01-01";
  const [anioBase, mesBase] = base.split("-").map(Number);
  const anio = (m: number, explicito?: string) => explicito ? Number(explicito) : m < mesBase ? anioBase + 1 : anioBase;
  const salida: CampoExtraido[] = [];

  const cierre = /(cerrad[oa]s?|cierre|no abriremos)[^.]*?\bdel? (\d{1,2}) de ([a-z]+)(?: de (\d{4}))? al? (\d{1,2}) de ([a-z]+)(?: de (\d{4}))?/.exec(p);
  if (cierre) {
    const m1 = mes(cierre[3]), m2 = mes(cierre[6]);
    if (m1 && m2) {
      const a1 = anio(m1, cierre[4]);
      const a2 = cierre[7] ? Number(cierre[7]) : m2 < m1 ? a1 + 1 : a1;
      salida.push({ campo: "operacion.excepcion", afirmacion: "afirma", evidencia: oracion, regla: `${prefijo}.cierre-temporal`,
        observadoEn: opciones.observadoEn,
        valor: { desde: fechaIso(a1, m1, Number(cierre[2])), hasta: fechaIso(a2, m2, Number(cierre[5])), tipo: "cierre", detalle: oracion } });
    }
  }

  const hora = "(\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?\\s?m\\.?|p\\.?\\s?m\\.?|am|pm)?)";
  const especial = new RegExp(`\\bel (\\d{1,2}) de ([a-z]+)(?: de (\\d{4}))?[^.]*?(?:atenderemos|abriremos|horario)[^.]*?(?:de )?${hora}\\s*(?:a|-)\\s*${hora}`).exec(p);
  if (especial && !cierre) {
    const m = mes(especial[2]);
    const desde = hourStringTo24(/:/.test(especial[4]) || /m/.test(especial[4]) ? especial[4] : `${especial[4]}:00`);
    const hasta = hourStringTo24(/:/.test(especial[5]) || /m/.test(especial[5]) ? especial[5] : `${especial[5]}:00`);
    if (m && desde !== null && hasta !== null) {
      salida.push({ campo: "operacion.horarioEspecial", afirmacion: "afirma", evidencia: oracion, regla: `${prefijo}.horario-especial`,
        observadoEn: opciones.observadoEn,
        valor: { fecha: fechaIso(anio(m, especial[3]), m, Number(especial[1])),
          horario: `${formatMinutesToHHMM(desde)}–${formatMinutesToHHMM(hasta)}`, motivo: oracion } });
    }
  }
  return salida;
}

/** «Nueva sucursal en Esparza, Puntarenas»: un anuncio, no una confirmación. */
export function sucursalesAnunciadas(texto: string): { canton: string; provincia: string; evidencia: string }[] {
  return oraciones(texto).flatMap((oracion) => {
    const m = /nuevas? (?:sucursal|sede)[^.]*? en ([A-ZÁÉÍÓÚÑ][\wÁÉÍÓÚÑáéíóúñ ]+?), ([A-ZÁÉÍÓÚÑ][\wÁÉÍÓÚÑáéíóúñ]+)/u.exec(oracion);
    return m ? [{ canton: m[1].trim(), provincia: m[2].trim(), evidencia: oracion }] : [];
  });
}
