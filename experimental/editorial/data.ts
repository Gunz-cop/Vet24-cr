import snapshot from "../../docs/laboratorio/lab-06-0/ejemplo/resultado.json";
import index from "../../scripts/laboratorio/adquisicion/fixtures/catalogo/identificadores.json";
import policyJson from "../../scripts/laboratorio/adquisicion/politica.json";
import type { Politica } from "../../scripts/laboratorio/adquisicion/politica.ts";
import { construirCatalogo } from "../../scripts/laboratorio/adquisicion/catalogo.ts";
import { nombresEntidades } from "../../scripts/laboratorio/adquisicion/exportacion.ts";
import { describir, etiqueta } from "../../scripts/laboratorio/adquisicion/propuestas.ts";
import type { ResultadoMotor } from "../../scripts/laboratorio/adquisicion/motor.ts";
import { getExperimentalProfiles } from "../../src/laboratorio/directorio/provider.ts";
import { proposalTypes, type PanelData } from "./model.ts";

export function panelData(): PanelData {
  // JSON serializado por el motor y verificado por las pruebas de LAB-06.0.
  const result = snapshot as unknown as ResultadoMotor;
  const profiles = getExperimentalProfiles();
  const catalog = construirCatalogo(profiles, index);
  const names = nombresEntidades(result, catalog);
  const entities = new Map<string, { organizations: string[]; provinces: string[] }>();
  for (const org of catalog) {
    entities.set(org.id, { organizations: [org.nombre], provinces: org.sucursales.flatMap((branch) => branch.provincia ?? []) });
    for (const branch of org.sucursales) {
      entities.set(branch.id, { organizations: [org.nombre], provinces: branch.provincia ? [branch.provincia] : [] });
    }
  }
  for (const candidate of result.identidad.candidatos) {
    entities.set(candidate.id, { organizations: [candidate.nombre], provinces: candidate.provincia ? [candidate.provincia] : [] });
  }
  const unique = (values: string[]) => [...new Set(values)];
  return {
    meta: result.meta,
    policy: policyJson satisfies Politica,
    profiles,
    stats: { organizations: catalog.length, branches: catalog.reduce((count, org) => count + org.sucursales.length, 0) },
    proposals: result.propuestas.map((proposal) => {
      const ids = proposal.entidad.split(" ~ ");
      const locations = ids.flatMap((id) => entities.get(id) ?? []);
      const name = ids.map((id) => names.get(id) ?? id).join(" / ");
      const field = proposal.campo ? etiqueta(proposal.campo) : null;
      const title = field ? field[0].toUpperCase() + field.slice(1) : proposalTypes[proposal.tipo];
      const vigencia = result.vigencia.cola.filter((item) => ids.includes(item.entidad) && (!proposal.campo || item.campo === proposal.campo));
      return {
        proposal, name, title, field,
        organizations: unique(locations.flatMap((item) => item.organizations)),
        provinces: unique(locations.flatMap((item) => item.provinces)),
        current: proposal.actual?.lista?.join(" · ") ?? (proposal.actual ? describir(proposal.actual) : null),
        suggested: proposal.propuesto ? describir(proposal.propuesto) : null,
        options: proposal.opciones.map(describir),
        needsVerification: proposal.tipo === "pendiente-confirmar" || proposal.propuesto?.estado === "unconfirmed"
          || vigencia.some((item) => item.estado === "sin-verificar"),
      };
    }),
    freshness: result.vigencia.cola.map((item) => ({
      ...item, name: names.get(item.entidad) ?? item.entidad, label: etiqueta(item.campo),
    })),
  };
}
