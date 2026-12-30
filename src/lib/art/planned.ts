/**
 * Drawings with a place on the site and a prompt (scripts/site-art/pieces.md)
 * that may not be made yet. A made one stays listed: it is in both lists.
 */
export const PLANNED_ART_IDS = [
  "living-cat-lick",
  "living-kitten-peek",
  "living-puppy-bow",
  "living-myna-poses",
  "peek-puppy",
  "peek-sparrow",
  "peek-cow",
] as const;

export type PlannedArtId = (typeof PLANNED_ART_IDS)[number];
