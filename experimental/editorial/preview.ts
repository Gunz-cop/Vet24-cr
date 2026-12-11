import { proyectar } from "../../scripts/laboratorio/adquisicion/presentacion.ts";
import { revisar } from "../../scripts/laboratorio/adquisicion/revision.ts";
import type { Decision } from "../../scripts/laboratorio/adquisicion/contratos.ts";
import {
  additionalServiceLabels, attentionLabels, calendarLabels, claimValue, contactLabels, formatCoordinates,
  formatRange, serviceLabels, statuses, type Attention, type Branch, type Claim, type Contact,
  type Profile, type Service,
} from "../../src/laboratorio/fichas/model.ts";
import { displayMode, hoursLabels, hoursState, modeLabels } from "../../src/laboratorio/fichas/schedule.ts";
import type { EditorialProposal, PanelData } from "./model.ts";

export function previewFor(data: PanelData, item: EditorialProposal, decisions: Decision[], draft?: Decision) {
  const { proposal } = item;
  const effective = draft ? [...decisions.filter((d) => d.propuesta !== proposal.id), draft] : decisions;
  const revision = revisar(data.proposals.map((entry) => entry.proposal), effective);
  const projection = proyectar(data.profiles, revision, data.policy);
  const issue = projection.sinRepresentacion.find((entry) => entry.propuesta === proposal.id);
  const effect = projection.aplicadas.find((entry) => entry.propuesta === proposal.id);
  const base = data.profiles.find((profile) => profile.id === proposal.entidad ||
    profile.branches.some((branch) => branch.id === proposal.entidad) || profile.id === proposal.detalle?.organizacion);
  const profile = base
    ? projection.perfiles.find((candidate) => candidate.id === base.id) ?? base
    : proposal.tipo === "nueva-organizacion" && effect
      ? projection.perfiles.find((candidate) => candidate.slug === effect.efecto.split(":")[0])
      : undefined;
  const branchId = proposal.entidad.replace(/^cand:/, "");
  const branches = proposal.entidad.startsWith("suc:") || proposal.tipo === "nueva-sucursal"
    ? profile?.branches.filter((branch) => branch.id === branchId)
    : profile?.branches;
  return { profile, branches, issue, applied: !!effect };
}

const text = (value: string) => value;
const days = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

function row<T>(label: string, claim: Claim<T>, format: (value: T) => string, cutoff: string, calendar = false) {
  const value = claimValue(claim);
  const source = "source" in claim ? claim.source : null;
  const expired = !!source?.validUntil && source.validUntil < cutoff;
  return {
    label,
    status: statuses[claim.state].label,
    expiredLabel: expired ? (calendar ? "Finalizado" : "Vigencia vencida") : null,
    value: value === null ? "" : format(value),
    source,
    calendar,
  };
}

export type PreviewField = ReturnType<typeof row>;

function contactsFields(contacts: readonly Contact[], cutoff: string) {
  return contacts.map(({ channel, name, claim }) =>
    row(name ? `${contactLabels[channel]} · ${name}` : contactLabels[channel], claim, text, cutoff));
}

export function organizationFields(profile: Profile, cutoff: string) {
  return [
    ...profile.aliases.map((claim) => row("Nombre alternativo", claim, text, cutoff)),
    ...contactsFields(profile.contacts, cutoff),
  ];
}

export function previewFields(branch: Branch, cutoff: string) {
  return [
    { title: "Ubicación", fields: [
      row("Provincia y cantón", branch.location, ({ province, canton }) => [province, canton].filter(Boolean).join(" · "), cutoff),
      row("Distrito", branch.district, text, cutoff),
      row("Dirección", branch.address, text, cutoff),
      row("Coordenadas", branch.coordinates, formatCoordinates, cutoff),
    ] },
    { title: "Horario y atención", fields: [
      row("Modalidad declarada", branch.availability,
        ({ mode }) => displayMode(branch) === "incomplete" ? modeLabels.incomplete : modeLabels[mode], cutoff),
      row("Horario semanal", branch.hours, (week) => week.map((hours, i) => `${days[i]} · ${hours}`).join("\n"), cutoff),
      ...branch.calendar.map((claim) => {
        const change = claimValue(claim);
        return row(change ? calendarLabels[change.kind] : "Cambio de calendario", claim,
          ({ from, to, hours, detail }) => [formatRange(from, to), hours, detail].filter(Boolean).join("\n"), cutoff, true);
      }),
      ...Object.entries(branch.attention).map(([key, claim]) => row(attentionLabels[key as Attention].label, claim, text, cutoff)),
    ] },
    { title: "Canales de la sucursal", fields: contactsFields(branch.contacts, cutoff) },
    { title: "Servicios de la sucursal", fields: [
      ...Object.entries(branch.services).map(([key, claim]) => row(serviceLabels[key as Service], claim, text, cutoff)),
      ...branch.additionalServices.map(({ service, claim }) => row(additionalServiceLabels[service], claim, text, cutoff)),
    ] },
  ];
}

export function evaluationDay(item: EditorialProposal, cutoff: string) {
  const value = item.proposal.propuesto?.valor;
  const start = value && typeof value === "object" && ("desde" in value ? value.desde : "fecha" in value ? value.fecha : null);
  return start && start > cutoff ? start : cutoff;
}

function asOf<T>(claim: Claim<T>, day: string): Claim<T> {
  if (!("source" in claim) || !claim.source.validUntil || claim.source.validUntil >= day) return claim;
  return claim.state === "confirmed" ? { ...claim, state: "outdated" }
    : claim.state === "not-offered" ? { state: "unknown" } : claim;
}

export function evaluateSchedule(branch: Branch, day: string, time: string) {
  const instant = new Date(`${day}T${time}-06:00`);
  const state = hoursState({
    ...branch,
    availability: asOf(branch.availability, day),
    hours: asOf(branch.hours, day),
  }, instant);
  return { state, label: hoursLabels[state] };
}
