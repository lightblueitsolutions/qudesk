/**
 * The queue token print template (05 #59): which lines print, plus the tenant's own top and
 * bottom text. Stored as one JSON value per location; "all_fields_on" (the default) or an
 * object of switches and texts. Unknown or missing keys fall back to on / empty.
 */
export interface TokenFields {
  provider: boolean; counter: boolean; hall: boolean; booked: boolean; time: boolean; ahead: boolean; organisation: boolean;
  header: string; footer: string;
}

export const TOKEN_SWITCHES = ["provider", "counter", "hall", "booked", "time", "ahead", "organisation"] as const;
export type TokenSwitch = (typeof TOKEN_SWITCHES)[number];
export const TEXT_MAX = 300;

export const ALL_ON: TokenFields = { provider: true, counter: true, hall: true, booked: true, time: true, ahead: true, organisation: true, header: "", footer: "" };

export function tokenFieldsOf(v: unknown): TokenFields {
  if (!v || typeof v !== "object" || Array.isArray(v)) return { ...ALL_ON };
  const o = v as Record<string, unknown>;
  const out = { ...ALL_ON };
  for (const k of TOKEN_SWITCHES) if (typeof o[k] === "boolean") out[k] = o[k] as boolean;
  for (const k of ["header", "footer"] as const) if (typeof o[k] === "string") out[k] = String(o[k]).slice(0, TEXT_MAX);
  return out;
}
