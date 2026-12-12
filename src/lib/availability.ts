/**
 * Entrega 4 · proyección única de disponibilidad (#32 + matriz de #40).
 *
 * La comparten el servidor y el navegador (inicio, filtro «Abierto ahora», SOS, ficha y mapa),
 * por eso no tiene dependencias salvo el lector del horario de puerta.
 *
 * Entradas compactas, escritas en el HTML en build:
 *  - `data-schedule`: horario de puerta (ver `schedule-attr.ts`).
 *  - `data-emergency`: salida del resolver de urgencias (`emergency-access.ts`), codificada así:
 *      ''                      sin anuncio de urgencias
 *      'u'                     anuncia urgencias, disponibilidad por confirmar
 *      'r'                     urgencias reportadas por una fuente pública, sin confirmar
 *      'c:<modo>@<YYYY-MM-DD>' confirmado, con el último día de vigencia (hora de Costa Rica)
 *    Modos confirmados: `onsite` (presencial 24/7), `call` (guardia por llamada 24/7),
 *    `mobile` y `window` (no cuentan como 24/7).
 *
 * Reglas (SDD aprobado de la retirada de categorías públicas, en docs/):
 *  - Un cierre temporal vigente gana a todo.
 *  - Solo un 24/7 confirmado y vigente abre fuera del horario de puerta. La guardia por llamada
 *    cuenta como 24/7 y siempre lleva «Llama antes de ir».
 *  - Reportado o por confirmar nunca abre: fuera del horario de puerta queda «por confirmar».
 *  - El estado en vivo nunca convierte reportado o por confirmar en confirmado.
 */
import { evaluateScheduleAttr, getCostaRicaTime, type AttrState } from './schedule-attr.ts';

export type EmergencyCode =
  | { kind: 'none' }
  | { kind: 'unknown' }
  | { kind: 'reported' }
  | { kind: 'confirmed'; mode: 'onsite' | 'call' | 'mobile' | 'window'; until: string };

export type AccessKind = 'confirmed_247' | 'confirmed_other' | 'reported' | 'declared' | 'none';

export interface Availability {
  state: AttrState;
  /** `door`: por el horario de puerta; `emergency`: por un 24/7 confirmado; `closure`: cierre temporal. */
  via: 'door' | 'emergency' | 'closure' | 'none';
  access: AccessKind;
  /** Etiqueta del estado, igual en todas las superficies. */
  label: string;
  /** Indicación pública para urgencias, o `null`. */
  instruction: string | null;
  /** Texto de urgencias de la sede (modalidad), o `null` si no anuncia urgencias. */
  emergencyLabel: string | null;
  /** Abierta y apta para el SOS como opción actual. */
  sosOption: boolean;
  /** Solo como último recurso del SOS, rotulada como tal. */
  sosFallback: boolean;
}

export const CALL_FIRST = 'Llama antes de ir';
export const EMERGENCY_UNKNOWN = 'Disponibilidad de urgencias por confirmar';
export const EMERGENCY_REPORTED = 'Urgencias reportadas; confirma por teléfono';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export function parseEmergencyAttr(attr: string | null | undefined): EmergencyCode | null {
  const value = (attr ?? '').trim();
  if (value === '') return { kind: 'none' };
  if (value === 'u') return { kind: 'unknown' };
  if (value === 'r') return { kind: 'reported' };
  const match = /^c:(onsite|call|mobile|window)@(\d{4}-\d{2}-\d{2})$/.exec(value);
  if (!match || !datePattern.test(match[2]) || Number.isNaN(Date.parse(`${match[2]}T00:00:00Z`))) return null;
  return { kind: 'confirmed', mode: match[1] as 'onsite' | 'call' | 'mobile' | 'window', until: match[2] };
}

export function encodeEmergency(code: EmergencyCode): string {
  if (code.kind === 'none') return '';
  if (code.kind === 'unknown') return 'u';
  if (code.kind === 'reported') return 'r';
  return `c:${code.mode}@${code.until}`;
}

/** Fecha civil de Costa Rica (UTC-6, sin horario de verano). */
export function costaRicaDate(now: Date): string {
  return new Date(now.getTime() - 6 * 3600_000).toISOString().slice(0, 10);
}

const STATE_LABEL: Record<AttrState, string> = { OPEN: 'Abierto ahora', CLOSED: 'Cerrado ahora', UNCONFIRMED: 'Horario por confirmar' };

export interface ProjectInput {
  schedule: string;
  emergency: string | null | undefined;
  now?: Date;
  /** Cierre temporal vigente publicado desde el panel (D1). */
  temporarilyClosed?: boolean;
}

export function projectAvailability({ schedule, emergency, now = new Date(), temporarilyClosed = false }: ProjectInput): Availability {
  const code = parseEmergencyAttr(emergency) ?? { kind: 'unknown' as const };
  // Una confirmación vencida se proyecta como por confirmar: nunca como confirmada.
  const live: EmergencyCode = code.kind === 'confirmed' && costaRicaDate(now) > code.until ? { kind: 'unknown' } : code;
  const is247 = live.kind === 'confirmed' && (live.mode === 'onsite' || live.mode === 'call');
  const access: AccessKind = live.kind === 'confirmed' ? (is247 ? 'confirmed_247' : 'confirmed_other')
    : live.kind === 'reported' ? 'reported' : live.kind === 'unknown' ? 'declared' : 'none';
  const emergencyLabel = live.kind === 'none' ? null
    : live.kind === 'unknown' ? EMERGENCY_UNKNOWN
    : live.kind === 'reported' ? EMERGENCY_REPORTED
    : live.mode === 'onsite' ? 'Urgencias 24/7 en el lugar'
    : live.mode === 'call' ? 'Urgencias 24/7 por llamada'
    : live.mode === 'mobile' ? 'Atención móvil fuera de horario'
    : 'Urgencias en horario limitado';
  // Sin confirmación presencial con admisión sin cita, toda urgencia empieza por una llamada.
  const instruction = live.kind === 'none' ? null : live.kind === 'confirmed' && live.mode === 'onsite' ? null : CALL_FIRST;

  if (temporarilyClosed) {
    return { state: 'CLOSED', via: 'closure', access, label: 'Cerrado temporalmente', instruction, emergencyLabel, sosOption: false, sosFallback: false };
  }
  const time = getCostaRicaTime(now);
  const door = evaluateScheduleAttr(schedule, time).state;
  if (is247) {
    // Abierta por la puerta o por la guardia: en ambos casos cuenta como abierta.
    const via = door === 'OPEN' ? 'door' : 'emergency';
    return { state: 'OPEN', via, access, label: 'Abierto ahora', instruction, emergencyLabel, sosOption: true, sosFallback: false };
  }
  return {
    state: door, via: door === 'UNCONFIRMED' ? 'none' : 'door', access, label: STATE_LABEL[door], instruction, emergencyLabel,
    // Abierta por horario de puerta: hay personal en el local. Reportado o por confirmar nunca se promueve.
    sosOption: door === 'OPEN',
    sosFallback: door !== 'OPEN' && (access === 'reported' || access === 'declared'),
  };
}

export interface SosCandidate { availability: Availability; distanceKm: number; hasPhone: boolean; reviewedUntil?: string }

/**
 * Orden del SOS (SDD): opción actual confirmada, modalidad compatible, distancia, canal, vigencia.
 * Abierta por puerta o por 24/7 confirmado son igual de compatibles: gana la más cercana.
 * Sin opción actual, el último recurso es la más cercana que anuncia urgencias, rotulada así.
 */
export function compareSos(a: SosCandidate, b: SosCandidate): number {
  const rank = (c: SosCandidate) => c.availability.sosOption ? 0 : c.availability.sosFallback ? 1 : 2;
  return rank(a) - rank(b)
    || a.distanceKm - b.distanceKm
    || Number(b.hasPhone) - Number(a.hasPhone)
    || (b.reviewedUntil ?? '').localeCompare(a.reviewedUntil ?? '');
}

/**
 * Fichas marcadas para revisión: no se ofrecen como «abiertas ahora» en ninguna superficie
 * (contador de Inicio, filtro, SOS), aunque sigan en el directorio. Antes solo el filtro las
 * ocultaba y el contador sí las sumaba.
 */
export function needsReview(clinic: { record_status?: string; confidence_score?: string }): boolean {
  return clinic.record_status === 'REVIEW_REQUIRED' || clinic.confidence_score === 'low';
}
