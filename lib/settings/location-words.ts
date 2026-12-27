/**
 * v6.1 §3.2 (D-0205): the common words a tenant can pick for a location, or type its own.
 * "Brand" is refused: QuDesk has no brand layer above a location (owner addition at the build start), so
 * calling a location a brand would mislead every screen and report.
 */
export const LOCATION_WORD_PRESETS: readonly { word: string; plural: string }[] = [
  { word: "Location", plural: "Locations" },
  { word: "Store", plural: "Stores" },
  { word: "Outlet", plural: "Outlets" },
  { word: "Branch", plural: "Branches" },
  { word: "Site", plural: "Sites" },
  { word: "Office", plural: "Offices" },
  { word: "Unit", plural: "Units" },
];

/** True for a word QuDesk refuses as the name of a location ("Brand", "Brands", any case). */
export function isRefusedLocationWord(word: string): boolean {
  return /^brands?$/i.test(word.trim());
}

/** The preset that matches a saved pair, or "custom". */
export function presetOf(word: string, plural: string, of = LOCATION_WORD_PRESETS): string {
  const p = of.find((x) => x.word.toLowerCase() === word.trim().toLowerCase() && x.plural.toLowerCase() === plural.trim().toLowerCase());
  return p ? p.word : "custom";
}

/** v8.1 §3.3 (D-0467): common words for the person who runs a location. */
export const HEAD_WORD_PRESETS: readonly { word: string; plural: string }[] = [
  { word: "Location head", plural: "Location heads" },
  { word: "Branch head", plural: "Branch heads" },
  { word: "Branch manager", plural: "Branch managers" },
  { word: "Store manager", plural: "Store managers" },
  { word: "Site lead", plural: "Site leads" },
];
