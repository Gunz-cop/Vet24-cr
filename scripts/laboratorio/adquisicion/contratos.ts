// LAB-06.0 · Contratos de información del motor de adquisición.
// Solo tipos y listas cerradas: ninguna etapa depende de otra salvo a través de estas formas.
import type { Profile } from "../../../src/laboratorio/fichas/model.ts";

export const tiposFuente = [
  "sitio-web", "directorio", "google-business", "facebook", "instagram",
  "comunicado", "llamada", "organizacion", "reporte-usuario",
] as const;
export type TipoFuente = (typeof tiposFuente)[number];

/** Campos normalizables. El prefijo indica la familia que rige la vigencia y la prioridad. */
export const campos = [
  "organizacion.nombre", "organizacion.alias",
  "sucursal.nombre",
  "ubicacion.provincia", "ubicacion.canton", "ubicacion.distrito", "ubicacion.direccion", "ubicacion.coordenadas",
  "contacto.telefono", "contacto.whatsapp", "contacto.correo", "contacto.web",
  "contacto.facebook", "contacto.instagram", "contacto.otro",
  "operacion.horario", "operacion.modalidad", "operacion.atencion24h", "operacion.horarioExtendido",
  "operacion.bajoLlamada", "operacion.emergencias", "operacion.presenciaNocturna",
  "operacion.horarioEspecial", "operacion.excepcion",
  "servicio.hospitalizacion", "servicio.cirugia", "servicio.cuidadosIntensivos", "servicio.exoticos",
  "servicio.imagenes", "servicio.laboratorio", "servicio.otros",
] as const;
export type Campo = (typeof campos)[number];
export type Familia = "identidad" | "ubicacion" | "contacto" | "horario" | "disponibilidad" | "servicio";

export function familia(campo: Campo): Familia {
  if (campo.startsWith("organizacion.") || campo.startsWith("sucursal.")) return "identidad";
  if (campo.startsWith("ubicacion.")) return "ubicacion";
  if (campo.startsWith("contacto.")) return "contacto";
  if (campo === "operacion.horario" || campo === "operacion.horarioEspecial" || campo === "operacion.excepcion") return "horario";
  if (campo.startsWith("operacion.")) return "disponibilidad";
  return "servicio";
}

/** Campos que admiten varios valores simultáneos: dos teléfonos no se contradicen. */
export const camposMultiples: readonly Campo[] = [
  "organizacion.alias", "contacto.telefono", "contacto.whatsapp", "contacto.correo", "contacto.otro",
  "operacion.horarioEspecial", "operacion.excepcion",
];
/** Campos de organización; el resto pertenece a una sucursal. */
export const camposOrganizacion: readonly Campo[] = [
  "organizacion.nombre", "organizacion.alias", "contacto.web", "contacto.facebook", "contacto.instagram",
];

/** afirma: la fuente lo declara. niega: negativa expresa. menciona: referencia ambigua, nunca confirma. */
export type Afirmacion = "afirma" | "niega" | "menciona";

/** Estados de LAB-05. `unknown` nunca se deduce de una negativa ni al revés. */
export type EstadoFicha = "confirmed" | "unconfirmed" | "not-offered" | "unknown" | "outdated";

export type Semana = readonly [string, string, string, string, string, string, string];
export interface Coordenadas { lat: number; lng: number }
export interface Excepcion { desde: string; hasta: string; tipo: "cierre" | "horario"; detalle: string }
export interface HorarioEspecial { fecha: string; horario: string; motivo: string }
export type Modalidad = "always" | "extended" | "on-call" | "daytime" | "appointment";
export type Valor = string | boolean | Semana | Coordenadas | Excepcion | HorarioEspecial | null;

// ── Adquisición ──────────────────────────────────────────────────────────────

export interface DescriptorFuente {
  id: string;
  tipo: TipoFuente;
  /** Proveedor que entregó el documento (fixture local en LAB-06.0). */
  proveedor: string;
  archivo: string;
  /** Cuándo se obtuvo el documento. */
  adquiridoEn: string;
  /** Fecha a la que se refiere la información, si el documento no la declara por registro. */
  observadoEn: string;
  /** Fuente de la que esta copia reproduce los datos: no aporta un origen independiente. */
  copiaDe?: string;
  nota?: string;
}

export interface Documento {
  fuente: DescriptorFuente;
  contenido: string;
  /** sha256 del contenido: clave de reutilización y de trazabilidad. */
  hash: string;
}

/** Puerto de proveedor: cualquier origen futuro (API comercial, carga manual, F4) entrega documentos así. */
export interface ProveedorFuentes {
  readonly nombre: string;
  listar(): readonly DescriptorFuente[];
  leer(fuente: DescriptorFuente): string;
}

// ── Extracción ───────────────────────────────────────────────────────────────

export interface CampoExtraido {
  campo: Campo;
  valor: unknown;
  afirmacion: Afirmacion;
  /** Fragmento literal que justifica el valor. */
  evidencia: string;
  /** Regla determinista que lo produjo. */
  regla: string;
  observadoEn?: string;
}

export interface RegistroExtraido {
  /** Índice estable dentro del documento. */
  ref: string;
  organizacion: string;
  sucursal?: string;
  observadoEn?: string;
  campos: CampoExtraido[];
}

export interface Extractor {
  readonly tipo: TipoFuente;
  readonly version: string;
  extraer(documento: Documento): RegistroExtraido[];
}

// ── Normalización ────────────────────────────────────────────────────────────

export interface Observacion {
  id: string;
  fuenteId: string;
  tipoFuente: TipoFuente;
  documentoHash: string;
  registroRef: string;
  campo: Campo;
  afirmacion: Afirmacion;
  valor: Valor;
  /** Clave de comparación del valor normalizado. */
  clave: string;
  evidencia: string;
  regla: string;
  observadoEn: string;
  adquiridoEn: string;
  /** Origen para contar independencia: una copia comparte origen con su fuente. */
  origen: string;
}

export interface IncidenciaNormalizacion { registro: string; campo: Campo; codigo: string; detalle: string }

export interface RegistroNormalizado {
  id: string;
  fuenteId: string;
  tipoFuente: TipoFuente;
  organizacion: string;
  sucursal?: string;
  claves: ClavesIdentidad;
  observaciones: Observacion[];
}

export interface ClavesIdentidad {
  nombre: string[];
  telefonos: string[];
  correos: string[];
  dominios: string[];
  redes: string[];
  provincia?: string;
  canton?: string;
}

// ── Catálogo e identidad ─────────────────────────────────────────────────────

export interface SucursalCatalogo {
  id: string;
  slug: string;
  nombre: string;
  provincia?: string;
  canton?: string;
  telefonos: string[];
  correos: string[];
  /** Valores vigentes del catálogo traducidos a campos del motor. */
  valores: Partial<Record<Campo, ValorCatalogo>>;
}

export interface ValorCatalogo {
  estado: EstadoFicha; valor: Valor; clave: string; fecha: string | null; fuente: string | null;
  /** Campos múltiples: claves de todos los valores registrados. */
  lista?: string[];
}

export interface OrganizacionCatalogo {
  id: string;
  slug: string;
  nombre: string;
  alias: string[];
  dominios: string[];
  redes: string[];
  valores: Partial<Record<Campo, ValorCatalogo>>;
  sucursales: SucursalCatalogo[];
}

/** Puerto de catálogo: hoy lo implementa el directorio experimental; mañana, las fichas verificadas. */
export interface PuertoCatalogo {
  readonly nombre: string;
  organizaciones(): readonly OrganizacionCatalogo[];
  perfiles(): readonly Profile[];
}

export type Confianza = "alta" | "media";
export interface Vinculo {
  registro: string;
  fuenteId: string;
  nombreObservado: string;
  organizacionId: string;
  sucursalId: string | null;
  confianza: Confianza;
  motivos: string[];
}

export interface Candidato {
  id: string;
  tipo: "organizacion" | "sucursal";
  organizacionId: string | null;
  nombre: string;
  sucursal?: string;
  provincia?: string;
  canton?: string;
  registros: string[];
  similares: { organizacionId: string; puntuacion: number; motivo: string }[];
}

export interface CoincidenciaPosible {
  id: string;
  entidades: string[];
  puntuacion: number;
  motivos: string[];
}

// ── Contraste, vigencia y propuestas ─────────────────────────────────────────

export interface ValorConsolidado {
  clave: string;
  valor: Valor;
  afirmacion: Afirmacion;
  observaciones: string[];
  origenes: number;
  confirmable: boolean;
  ultimaObservacion: string;
  ultimaConfirmacion: string | null;
}

export interface CampoConsolidado {
  entidad: string;
  campo: Campo;
  valores: ValorConsolidado[];
  contradiccion: boolean;
  catalogo: ValorCatalogo | null;
}

export const tiposPropuesta = [
  "nueva-organizacion", "nueva-sucursal", "actualizacion-horario", "actualizacion-contacto",
  "actualizacion-direccion", "incorporacion-servicio", "actualizacion-servicio", "pendiente-confirmar",
  "contradiccion", "posible-duplicidad", "informacion-desactualizada",
] as const;
export type TipoPropuesta = (typeof tiposPropuesta)[number];
export type Prioridad = "alta" | "media" | "baja";

export interface Procedencia {
  observacion: string;
  fuente: string;
  tipoFuente: TipoFuente;
  documento: string;
  archivo: string;
  observadoEn: string;
  adquiridoEn: string;
  regla: string;
  evidencia: string;
}

export interface Opcion { valor: Valor; afirmacion: Afirmacion; origenes: number; confirmable: boolean; procedencia: string[] }

export interface Propuesta {
  id: string;
  tipo: TipoPropuesta;
  entidad: string;
  campo: Campo | null;
  prioridad: Prioridad;
  motivo: string;
  actual: ValorCatalogo | null;
  propuesto: { estado: EstadoFicha; valor: Valor } | null;
  opciones: Opcion[];
  procedencia: Procedencia[];
  detalle?: Record<string, unknown>;
  /** Ninguna propuesta se aplica sola. */
  estado: "pendiente";
}

export type EstadoVigencia = "vigente" | "proxima-revision" | "desactualizada" | "sin-verificar";
export interface ElementoVigencia {
  entidad: string;
  campo: Campo;
  estado: EstadoVigencia;
  edadDias: number | null;
  ultimaConfirmacion: string | null;
  limiteDias: number;
  puntuacion: number;
}

// ── Revisión editorial ───────────────────────────────────────────────────────

export interface Decision { propuesta: string; decision: "aceptar" | "rechazar" | "aplazar"; opcion?: number; nota?: string }
