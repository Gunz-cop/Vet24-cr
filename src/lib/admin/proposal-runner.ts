/**
 * Retired legacy writer (H-11). Kept only as an inert compatibility seam.
 * Never inspect or mutate D1, read credentials, call GitHub, retry, or adopt
 * existing branches/PRs. Pending legacy proposals remain private in D1.
 * There is deliberately no configuration switch to re-enable this writer.
 */
export async function runProposalRunner(_env: unknown) {
  return { processed: 0, skipped: true, reason: "LEGACY_WRITER_RETIRED" } as const;
}
