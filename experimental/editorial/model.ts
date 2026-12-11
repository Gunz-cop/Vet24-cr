import type { Decision, ElementoVigencia, Propuesta, TipoPropuesta } from "../../scripts/laboratorio/adquisicion/contratos.ts";
import type { ResultadoMotor } from "../../scripts/laboratorio/adquisicion/motor.ts";
import type { Politica } from "../../scripts/laboratorio/adquisicion/politica.ts";
import type { Profile } from "../../src/laboratorio/fichas/model.ts";

export const proposalTypes: Record<TipoPropuesta, string> = {
  "nueva-organizacion": "Nueva organización",
  "nueva-sucursal": "Nueva sucursal",
  "actualizacion-horario": "Actualización de horario",
  "actualizacion-contacto": "Actualización de contacto",
  "actualizacion-direccion": "Actualización de dirección",
  "incorporacion-servicio": "Incorporación de servicio",
  "actualizacion-servicio": "Actualización de servicio",
  "pendiente-confirmar": "Pendiente de confirmar",
  contradiccion: "Contradicción",
  "posible-duplicidad": "Posible duplicidad",
  "informacion-desactualizada": "Información desactualizada",
};

export const decisionLabels = { aceptar: "Aceptada", rechazar: "Rechazada", aplazar: "Aplazada", pendiente: "Pendiente" };
export const freshnessLabels = {
  vigente: "Vigente", "proxima-revision": "Próxima revisión",
  desactualizada: "Desactualizado", "sin-verificar": "Sin verificar",
};

export interface EditorialProposal {
  proposal: Propuesta;
  name: string;
  title: string;
  field: string | null;
  organizations: string[];
  provinces: string[];
  current: string | null;
  suggested: string | null;
  options: string[];
  needsVerification: boolean;
}

export interface PanelData {
  meta: ResultadoMotor["meta"];
  policy: Politica;
  profiles: readonly Profile[];
  stats: { organizations: number; branches: number };
  proposals: EditorialProposal[];
  freshness: (ElementoVigencia & { name: string; label: string })[];
}

export type HistoryItem = Decision & { fecha: string };
export interface LocalReview {
  history: HistoryItem[];
  notes: Record<string, string>;
  options: Record<string, number>;
}
