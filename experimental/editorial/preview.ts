import { proyectar } from "../../scripts/laboratorio/adquisicion/presentacion.ts";
import { revisar } from "../../scripts/laboratorio/adquisicion/revision.ts";
import type { Decision } from "../../scripts/laboratorio/adquisicion/contratos.ts";
import { serviceLabels, statuses, type Branch, type Claim, type Service } from "../../src/laboratorio/fichas/model.ts";
import type { EditorialProposal, PanelData } from "./model.ts";

export function previewFor(data: PanelData, item: EditorialProposal, decisions: Decision[], draft?: Decision) {
  const { proposal } = item;
  const effective = draft ? [...decisions.filter((d) => d.propuesta !== proposal.id), draft] : decisions;
  const revision = revisar(data.proposals.map((entry) => entry.proposal), effective);
  const projection = proyectar(data.profiles, revision);
  const issue = projection.sinRepresentacion.find((entry) => entry.propuesta === proposal.id);
  const effect = projection.aplicadas.find((entry) => entry.propuesta === proposal.id);
  const applied = !!effect;
  let organization: string | undefined;
  let branchSlug: string | undefined;
  if (proposal.entidad.startsWith("suc:")) [organization, branchSlug] = proposal.entidad.slice(4).split("/");
  else if (proposal.entidad.startsWith("org:")) organization = proposal.entidad.slice(4);
  else if (proposal.tipo === "nueva-organizacion" && effect) organization = effect.efecto.split(":")[0];
  else if (proposal.tipo === "nueva-sucursal") {
    organization = String(proposal.detalle?.organizacion ?? "").replace(/^org:/, "");
    if (effect) {
      const base = data.profiles.find((profile) => profile.slug === organization);
      const projected = projection.perfiles.find((profile) => profile.slug === organization);
      branchSlug = projected?.branches.find((branch) => !base?.branches.some((original) => original.slug === branch.slug))?.slug;
    }
  }
  const profile = projection.perfiles.find((candidate) => candidate.slug === organization)
    ?? data.profiles.find((candidate) => candidate.slug === organization);
  const branches = branchSlug ? profile?.branches.filter((branch) => branch.slug === branchSlug) : profile?.branches;
  return { profile, branches, issue, applied };
}

export function previewFields(branch: Branch) {
  const row = <T>(label: string, claim: Claim<T>, format: (value: T) => string) => ({
    label, status: statuses[claim.state].label,
    value: "value" in claim && claim.value !== null ? format(claim.value) : "",
    source: "source" in claim ? claim.source : null,
  });
  const days = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
  return [
    row("Ubicación", branch.location, (value) => [value.province, value.canton, value.address].join(" · ")),
    row("Modalidad", branch.availability, (value) => value.label),
    row("Horario semanal", branch.hours, (value) => value.map((hours, i) => `${days[i]} · ${hours}`).join("\n")),
    row("Contacto", branch.contacts, (value) => value.map((contact) => `${contact.channel} · ${contact.display}`).join("\n")),
    ...Object.entries(branch.services).map(([key, claim]) => row(serviceLabels[key as Service], claim, (value) => value)),
  ];
}
