import { profiles } from "../fichas/data.ts";
import type { Profile } from "../fichas/model.ts";

export function getExperimentalProfiles(): readonly Profile[] {
  return profiles;
}
