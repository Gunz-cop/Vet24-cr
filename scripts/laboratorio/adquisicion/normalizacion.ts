// Normalización determinista: cada valor extraído se convierte en un valor canónico y una clave de
// comparación, o en una incidencia. Nada se corrige por aproximación ni se completa por deducción.
import { parseLegacySchedule, formatMinute } from "../../../src/lib/schedule.ts";
import type { ScheduleDay } from "../../../src/lib/schedule.ts";
import type {
  Campo, CampoExtraido, ClavesIdentidad, Documento, IncidenciaNormalizacion, Modalidad, Observacion,
  RegistroExtraido, RegistroNormalizado, Semana, Valor,
} from "./contratos.ts";
import { camposOrganizacion } from "./contratos.ts";
import { normalizarCanton, normalizarProvincia } from "./geografia.ts";
import type { Politica } from "./politica.ts";
import { corto, plano } from "./texto.ts";

// ── Valores simples ──────────────────────────────────────────────────────────

/** Ocho dígitos, con o sin prefijo 506. Formato canónico «+506 XXXX-XXXX». */
export function normalizarTelefono(texto: string): string | null {
  let digitos = String(texto).replace(/\D/g, "");
  if (digitos.length === 11 && digitos.startsWith("506")) digitos = digitos.slice(3);
  return digitos.length === 8 ? `+506 ${digitos.slice(0, 4)}-${digitos.slice(4)}` : null;
}

export function normalizarCorreo(texto: string): string | null {
  const correo = String(texto).trim().toLowerCase();
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(correo) ? correo : null;
}

export function normalizarUrl(texto: string): { url: string; dominio: string } | null {
  const crudo = String(texto).trim();
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(crudo) ? crudo : `https://${crudo}`);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    const dominio = url.hostname.toLowerCase().replace(/^www\./, "");
    const ruta = url.pathname.replace(/\/+$/, "");
    return { url: `https://${dominio}${ruta}`, dominio };
  } catch {
    return null;
  }
}

/** «facebook:usuario» o «instagram:usuario», desde URL o @usuario. */
export function normalizarRed(red: "facebook" | "instagram", texto: string): string | null {
  const crudo = String(texto).trim();
  const desdeUrl = new RegExp(`${red}\\.com/([A-Za-z0-9._-]+)`, "i").exec(crudo)?.[1];
  const usuario = desdeUrl ?? /^@?([A-Za-z0-9._-]{2,})$/.exec(crudo)?.[1];
  return usuario ? `${red}:${usuario.toLowerCase()}` : null;
}

export function limpiarNombre(texto: string): string {
  return String(texto).replace(/\s+/g, " ").trim();
}

/** Tokens distintivos del nombre: sin palabras genéricas configuradas ni tildes. */
export function tokensNombre(nombre: string, politica: Politica): string[] {
  const genericas = new Set(politica.identidad.palabrasGenericas);
  return [...new Set(plano(nombre).replace(/[.,;/\-]/g, " ").split(" ").filter((t) => t && !genericas.has(t)))].sort();
}

// ── Horarios ─────────────────────────────────────────────────────────────────

export const diasSemana = ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo"] as const;
const diasIngles = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function textoDia(dia: ScheduleDay): string {
  if (dia.kind === "closed") return "Cerrado";
  if (dia.kind === "appointment") return "Con cita";
  if (dia.kind === "unknown") return "Por confirmar";
  if (dia.intervals.length === 1 && dia.intervals[0].start === 0 && dia.intervals[0].end === 1440) return "24 horas";
  return dia.intervals.map((i) => `${formatMinute(i.start)}–${formatMinute(i.end)}`).join(", ");
}

/** Texto libre → semana de lunes a domingo con el formato de LAB-05. Reutiliza el parser del sitio. */
export function semanaDesdeTexto(texto: string): Semana | null {
  const resultado = parseLegacySchedule(texto);
  if (resultado.status !== "parsed") return null;
  const d = resultado.schedule.days;
  return [1, 2, 3, 4, 5, 6, 0].map((i) => textoDia(d[i])) as unknown as Semana;
}

/** Mapa {lunes: "08:00-17:00", ...}. Un día ausente queda «Por confirmar», nunca «Cerrado». */
export function semanaDesdeMapa(mapa: Record<string, string>): Semana | null {
  const entradas = Object.fromEntries(Object.entries(mapa).map(([k, v]) => [plano(k), v]));
  const partes = diasSemana.filter((d) => entradas[d]).map((d) => `${d} ${entradas[d]}`);
  return partes.length ? semanaDesdeTexto(partes.join(" | ")) : null;
}

/** openingHoursSpecification de schema.org. opens=closes=00:00 significa cerrado. */
export function semanaDesdeSchemaOrg(especificacion: unknown): Semana | null {
  const lista = Array.isArray(especificacion) ? especificacion : [especificacion];
  const mapa: Record<string, string> = {};
  for (const e of lista as { dayOfWeek?: unknown; opens?: string; closes?: string }[]) {
    const dias = (Array.isArray(e?.dayOfWeek) ? e.dayOfWeek : [e?.dayOfWeek]).map((d) => String(d).split("/").pop());
    for (const dia of dias) {
      const i = diasIngles.indexOf(dia ?? "");
      if (i < 0 || !e.opens || !e.closes) continue;
      const tramo = e.opens === "00:00" && e.closes === "00:00" ? "cerrado"
        : e.opens === "00:00" && /^(23:59|24:00)$/.test(e.closes) ? "24 horas" : `${e.opens}-${e.closes}`;
      mapa[diasSemana[i]] = mapa[diasSemana[i]] ? `${mapa[diasSemana[i]]}, ${tramo}` : tramo;
    }
  }
  return Object.keys(mapa).length ? semanaDesdeMapa(mapa) : null;
}

const esSemana = (v: unknown): v is Semana => Array.isArray(v) && v.length === 7 && v.every((d) => typeof d === "string");

// ── Campo a campo ────────────────────────────────────────────────────────────

const modalidades: readonly Modalidad[] = ["always", "extended", "on-call", "daytime", "appointment"];
const booleanos = new Set<Campo>([
  "operacion.atencion24h", "operacion.horarioExtendido", "operacion.bajoLlamada", "operacion.emergencias",
  "operacion.presenciaNocturna", "servicio.hospitalizacion", "servicio.cirugia", "servicio.cuidadosIntensivos",
  "servicio.exoticos", "servicio.imagenes", "servicio.laboratorio",
]);

type Resultado = { valor: Valor; clave: string } | { incidencia: string };

function normalizarValor(c: CampoExtraido, provincia: string | null): Resultado {
  const v = c.valor;
  if (c.afirmacion === "menciona" && (v === null || v === undefined)) return { valor: null, clave: "mencion" };
  if (booleanos.has(c.campo)) {
    return c.afirmacion === "afirma" ? { valor: true, clave: "si" } : c.afirmacion === "niega" ? { valor: false, clave: "no" }
      : { valor: null, clave: "mencion" };
  }
  if (c.afirmacion === "niega") return { valor: null, clave: "no" };
  switch (c.campo) {
    case "organizacion.nombre": case "organizacion.alias": case "sucursal.nombre": case "ubicacion.distrito":
    case "ubicacion.direccion": case "servicio.otros": case "contacto.otro": {
      const texto = limpiarNombre(String(v ?? ""));
      return texto ? { valor: texto, clave: plano(texto) } : { incidencia: "texto-vacio" };
    }
    case "ubicacion.provincia": {
      const p = normalizarProvincia(String(v));
      return p ? { valor: p, clave: plano(p) } : { incidencia: "provincia-desconocida" };
    }
    case "ubicacion.canton": {
      const cn = normalizarCanton(String(v), provincia);
      if (cn) return { valor: cn, clave: plano(cn) };
      return { incidencia: provincia && normalizarCanton(String(v), null) ? "canton-fuera-de-provincia" : "canton-desconocido" };
    }
    case "ubicacion.coordenadas": {
      const { lat, lng } = (v ?? {}) as { lat?: unknown; lng?: unknown };
      const la = Number(lat), lo = Number(lng);
      if (!(la >= 5 && la <= 11.5 && lo >= -86.5 && lo <= -82.4)) return { incidencia: "coordenadas-fuera-de-costa-rica" };
      return { valor: { lat: la, lng: lo }, clave: `${la.toFixed(3)},${lo.toFixed(3)}` };
    }
    case "contacto.telefono": case "contacto.whatsapp": {
      const t = normalizarTelefono(String(v));
      return t ? { valor: t, clave: t } : { incidencia: "telefono-invalido" };
    }
    case "contacto.correo": {
      const e = normalizarCorreo(String(v));
      return e ? { valor: e, clave: e } : { incidencia: "correo-invalido" };
    }
    case "contacto.web": {
      const u = normalizarUrl(String(v));
      return u ? { valor: u.url, clave: u.url } : { incidencia: "url-invalida" };
    }
    case "contacto.facebook": case "contacto.instagram": {
      const r = normalizarRed(c.campo === "contacto.facebook" ? "facebook" : "instagram", String(v));
      return r ? { valor: r, clave: r } : { incidencia: "red-invalida" };
    }
    case "operacion.horario": {
      const semana = esSemana(v) ? v : typeof v === "string" ? semanaDesdeTexto(v)
        : v && typeof v === "object" && "esquema" in v ? semanaDesdeSchemaOrg((v as { esquema: unknown }).esquema)
        : v && typeof v === "object" ? semanaDesdeMapa(v as Record<string, string>) : null;
      return semana ? { valor: semana, clave: semana.join("|") } : { incidencia: "horario-no-interpretable" };
    }
    case "operacion.modalidad":
      return modalidades.includes(v as Modalidad) ? { valor: v as Modalidad, clave: String(v) } : { incidencia: "modalidad-desconocida" };
    case "operacion.horarioEspecial": {
      const h = v as { fecha?: string; horario?: string; motivo?: string };
      if (!h?.fecha || !/^\d{4}-\d{2}-\d{2}$/.test(h.fecha) || !h.horario) return { incidencia: "horario-especial-incompleto" };
      const valor = { fecha: h.fecha, horario: limpiarNombre(h.horario), motivo: limpiarNombre(h.motivo ?? "") };
      return { valor, clave: `${valor.fecha}|${plano(valor.horario)}` };
    }
    case "operacion.excepcion": {
      const e = v as { desde?: string; hasta?: string; tipo?: string; detalle?: string };
      if (!e?.desde || !e?.hasta || e.desde > e.hasta || !["cierre", "horario"].includes(e.tipo ?? "")) return { incidencia: "excepcion-incompleta" };
      const valor = { desde: e.desde, hasta: e.hasta, tipo: e.tipo as "cierre" | "horario", detalle: limpiarNombre(e.detalle ?? "") };
      return { valor, clave: `${valor.desde}..${valor.hasta}|${valor.tipo}` };
    }
    default:
      return { incidencia: "campo-sin-normalizador" };
  }
}

export interface ContextoNormalizacion { documento: Documento; politica: Politica }

export function normalizarRegistro(registro: RegistroExtraido, { documento, politica }: ContextoNormalizacion):
  { registro: RegistroNormalizado; incidencias: IncidenciaNormalizacion[] } {
  const { fuente } = documento;
  const id = `${fuente.id}#${registro.ref}`;
  const incidencias: IncidenciaNormalizacion[] = [];
  const provinciaCruda = registro.campos.find((c) => c.campo === "ubicacion.provincia")?.valor;
  const provincia = provinciaCruda ? normalizarProvincia(String(provinciaCruda)) : null;
  const observaciones: Observacion[] = [];
  registro.campos.forEach((c, indice) => {
    if (c.afirmacion === "niega" && !booleanos.has(c.campo)) {
      incidencias.push({ registro: id, campo: c.campo, codigo: "negativa-sin-sentido", detalle: c.evidencia });
      return;
    }
    const r = normalizarValor(c, provincia);
    if ("incidencia" in r) {
      incidencias.push({ registro: id, campo: c.campo, codigo: r.incidencia, detalle: c.evidencia });
      // Lo que no se interpreta se conserva como mención: el editor ve la evidencia, pero nunca confirma.
      if (c.campo === "operacion.horario") {
        observaciones.push(observacion(c, indice, { valor: null, clave: `texto:${plano(String(c.valor))}` }, "menciona"));
      }
      return;
    }
    observaciones.push(observacion(c, indice, r, c.afirmacion));
  });

  function observacion(c: CampoExtraido, indice: number, r: { valor: Valor; clave: string }, afirmacion: Observacion["afirmacion"]): Observacion {
    return {
      id: `obs:${corto(`${documento.hash}|${registro.ref}|${indice}|${c.campo}|${r.clave}`, 12)}`,
      fuenteId: fuente.id, tipoFuente: fuente.tipo, documentoHash: documento.hash, registroRef: registro.ref,
      campo: c.campo, afirmacion, valor: r.valor, clave: r.clave, evidencia: c.evidencia, regla: c.regla,
      observadoEn: c.observadoEn ?? registro.observadoEn ?? fuente.observadoEn,
      adquiridoEn: fuente.adquiridoEn,
      origen: fuente.copiaDe ?? fuente.id,
    };
  }

  const valores = (campo: Campo) => observaciones.filter((o) => o.campo === campo && o.afirmacion !== "niega" && o.valor !== null)
    .map((o) => String(o.valor));
  const dominios = valores("contacto.web").map((u) => normalizarUrl(u)!.dominio)
    .concat(valores("contacto.correo").map((e) => e.split("@")[1]))
    .filter((d) => !politica.identidad.dominiosCompartidos.includes(d));
  const nombre = limpiarNombre(registro.organizacion);
  const claves: ClavesIdentidad = {
    nombre: tokensNombre(nombre, politica),
    telefonos: [...new Set([...valores("contacto.telefono"), ...valores("contacto.whatsapp")])].sort(),
    correos: [...new Set(valores("contacto.correo"))].sort(),
    dominios: [...new Set(dominios)].sort(),
    redes: [...new Set([...valores("contacto.facebook"), ...valores("contacto.instagram")])].sort(),
    provincia: valores("ubicacion.provincia")[0],
    canton: valores("ubicacion.canton")[0],
  };
  return {
    registro: {
      id, fuenteId: fuente.id, tipoFuente: fuente.tipo, organizacion: nombre,
      sucursal: registro.sucursal ? limpiarNombre(registro.sucursal) : undefined, claves, observaciones,
    },
    incidencias,
  };
}

export const esCampoOrganizacion = (campo: Campo) => camposOrganizacion.includes(campo);
