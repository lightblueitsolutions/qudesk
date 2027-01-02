/**
 * The letterhead (v8.1 §8.14, D-0463): head and foot of everything that prints. The organisation has one; a location
 * keeps only the parts it changed. The database holds the same list (private.letterhead_defaults) and gives a print
 * the parts already put together. Names, address, numbers and logos are read live, never kept here.
 */
export const HEAD_SWITCHES = [
  "head_location_logo", "head_organisation_logo", "head_organisation", "head_location_name", "head_local_name",
  "head_address_line1", "head_address_line2", "head_address_line3", "head_city", "head_region", "head_postal_code", "head_country", "head_phone", "head_email",
] as const;
export type HeadSwitch = (typeof HEAD_SWITCHES)[number];
export const LETTERHEAD_SWITCHES = [...HEAD_SWITCHES, "foot_support", "preprinted"] as const;
export const LOGO_POSITIONS = ["left", "centre", "right"] as const;
export type LogoPosition = (typeof LOGO_POSITIONS)[number];
export const LINE_MAX = 100;
export const HEAD_LINES = 4;
export const FOOT_LINES = 3;

export type Letterhead = Record<(typeof LETTERHEAD_SWITCHES)[number], boolean> & { logo_position: LogoPosition; head_lines: string[]; foot_lines: string[] };

/** Owner's default head: logo, names and phone, city only; the organisation name is off. */
export const LETTERHEAD: Letterhead = {
  head_location_logo: true, head_organisation_logo: false, head_organisation: false, head_location_name: true, head_local_name: true,
  head_address_line1: false, head_address_line2: false, head_address_line3: false, head_city: true, head_region: false, head_postal_code: false,
  head_country: false, head_phone: true, head_email: false, foot_support: true, preprinted: false,
  logo_position: "centre", head_lines: [], foot_lines: [],
};

const linesOf = (v: unknown, most: number): string[] =>
  (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string").map((x) => x.trim().slice(0, LINE_MAX)).filter(Boolean).slice(0, most);

/** Every part, from what is stored or printed: the later one wins, junk is passed over. */
export function letterheadOf(...stored: unknown[]): Letterhead {
  const out = { ...LETTERHEAD };
  for (const s of stored) {
    if (!s || typeof s !== "object" || Array.isArray(s)) continue;
    const o = s as Record<string, unknown>;
    for (const k of LETTERHEAD_SWITCHES) if (typeof o[k] === "boolean") out[k] = o[k];
    if (LOGO_POSITIONS.includes(o.logo_position as LogoPosition)) out.logo_position = o.logo_position as LogoPosition;
    if ("head_lines" in o) out.head_lines = linesOf(o.head_lines, HEAD_LINES);
    if ("foot_lines" in o) out.foot_lines = linesOf(o.foot_lines, FOOT_LINES);
  }
  return out;
}

/** Only the parts that differ from what the form showed first: what somebody else changed meanwhile stays, and a location goes on following the rest. */
export function changedParts(now: Letterhead, was: unknown): Partial<Letterhead> {
  const before = letterheadOf(was);
  return Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k as keyof Letterhead])));
}

/** The letterhead as a form holds it: a switch is on when its box was ticked, a line for each line of the text. */
export function letterheadFrom(f: FormData): Letterhead {
  const text = (k: string) => String(f.get(k) ?? "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const out = { ...LETTERHEAD, logo_position: String(f.get("logo_position") ?? "centre") as LogoPosition, head_lines: text("head_lines"), foot_lines: text("foot_lines") };
  for (const k of LETTERHEAD_SWITCHES) out[k] = f.get(k) === "on";
  return out;
}
