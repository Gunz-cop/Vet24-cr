import { profilePath, type Branch, type Profile, type Service } from "../fichas/model.ts";
import { displayMode } from "../fichas/schedule.ts";
import { normalizeSearch, type FilterableBranch } from "./filter.ts";

export const cantonKey = (province: string, canton: string) => `${province}/${canton}`;

export interface DirectoryEntry {
  profile: Profile;
  branch: Branch;
  href: string;
  filters: FilterableBranch;
}

export function toDirectoryEntries(profiles: readonly Profile[]): DirectoryEntry[] {
  return profiles.flatMap((profile) => profile.branches.map((branch) => {
    const aliases = profile.aliases.flatMap((alias) => alias.state === "confirmed" ? [alias.value] : []);
    const location = branch.location.state === "confirmed" ? branch.location.value : null;
    const serviceKeys = Object.keys(branch.services) as Service[];
    return {
      profile,
      branch,
      href: profilePath(profile, branch),
      filters: {
        searchText: normalizeSearch([profile.name, branch.name, ...aliases].join(" ")),
        province: location?.province ?? "",
        canton: location ? cantonKey(location.province, location.canton) : "",
        mode: displayMode(branch),
        services: serviceKeys.filter((key) => branch.services[key].state === "confirmed"),
      },
    };
  }));
}

export function directoryLocations(entries: readonly DirectoryEntry[]) {
  const provinces = new Map<string, Set<string>>();
  for (const { branch } of entries) {
    if (branch.location.state !== "confirmed") continue;
    const { province, canton } = branch.location.value;
    const cantons = provinces.get(province) ?? new Set<string>();
    cantons.add(canton);
    provinces.set(province, cantons);
  }
  const sort = (left: string, right: string) => left.localeCompare(right, "es-CR");
  return [...provinces.keys()].sort(sort).map((province) => ({
    province, cantons: [...provinces.get(province)!].sort(sort),
  }));
}
