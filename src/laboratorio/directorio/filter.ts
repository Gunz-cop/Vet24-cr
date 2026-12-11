import type { Service } from "../fichas/model.ts";
import type { DisplayMode } from "../fichas/schedule.ts";

export interface FilterableBranch {
  searchText: string;
  province: string;
  canton: string;
  mode: DisplayMode;
  services: readonly Service[];
}

export function normalizeSearch(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es-CR").trim();
}

export function filterBranches<T extends FilterableBranch>(entries: readonly T[], filters: {
  query: string;
  province: string;
  canton: string;
  mode: string;
  services: readonly string[];
}) {
  const terms = normalizeSearch(filters.query).split(/\s+/).filter(Boolean);
  return entries.filter((entry) =>
    terms.every((term) => entry.searchText.includes(term)) &&
    (!filters.province || entry.province === filters.province) &&
    (!filters.canton || entry.canton === filters.canton) &&
    (!filters.mode || entry.mode === filters.mode) &&
    filters.services.every((service) => entry.services.some((key) => key === service)),
  );
}
