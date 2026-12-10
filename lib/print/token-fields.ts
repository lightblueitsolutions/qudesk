/**
 * The print template of a location (05 #59, owner changes D-0125 and D-0126): which lines of
 * the receipt head and of the queue token print, plus the tenant's own top and bottom text.
 * Stored as one JSON value per location; "all_fields_on" (the original default) or an object.
 * Missing or unknown keys fall back to DEFAULTS. The receipt head is shared by every print
 * at the location (token and pickup slip).
 */
import { subdivisionName } from "@/lib/regions/subdivisions";

export const HEAD_SWITCHES = [
  "head_location_logo", "head_organisation_logo", "head_organisation", "head_location_name", "head_local_name",
  "head_address_line1", "head_address_line2", "head_city", "head_region", "head_postal_code", "head_country", "head_phone",
] as const;
export const BODY_SWITCHES = ["provider", "counter", "hall", "booked", "time", "ahead"] as const;
export const TOKEN_SWITCHES = [...HEAD_SWITCHES, ...BODY_SWITCHES] as const;
export type TokenSwitch = (typeof TOKEN_SWITCHES)[number];
export type HeadSwitch = (typeof HEAD_SWITCHES)[number];
export const TEXT_MAX = 300;

export type TokenFields = Record<TokenSwitch, boolean> & { header: string; footer: string };

/** Owner's default head: logo, names and phone, city only; the organisation name is off. */
export const DEFAULTS: TokenFields = {
  head_location_logo: true, head_organisation_logo: false, head_organisation: false, head_location_name: true, head_local_name: true,
  head_address_line1: false, head_address_line2: false, head_city: true, head_region: false, head_postal_code: false, head_country: false, head_phone: true,
  provider: true, counter: true, hall: true, booked: true, time: true, ahead: true,
  header: "", footer: "",
};

export function tokenFieldsOf(v: unknown): TokenFields {
  const out = { ...DEFAULTS };
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  const o = v as Record<string, unknown>;
  for (const k of TOKEN_SWITCHES) if (typeof o[k] === "boolean") out[k] = o[k] as boolean;
  for (const k of ["header", "footer"] as const) if (typeof o[k] === "string") out[k] = String(o[k]).slice(0, TEXT_MAX);
  return out;
}

/** The location details a receipt head can show (from print_head). */
export interface HeadData {
  organisation_name: string; organisation_logo: string | null; location_logo: string | null; location_name: string; local_name: string | null;
  address_line1: string | null; address_line2: string | null; city: string | null; region: string | null; postal_code: string | null;
  country: string | null; phone: string | null;
}

/** The text lines of the head, in print order, after the switches (logos are separate). */
export function headLines(h: HeadData, f: TokenFields, countryName: (code: string) => string): { kind: "org" | "name" | "local" | "addr" | "phone"; text: string }[] {
  const lines: { kind: "org" | "name" | "local" | "addr" | "phone"; text: string }[] = [];
  if (f.head_organisation && h.organisation_name) lines.push({ kind: "org", text: h.organisation_name });
  if (f.head_location_name && h.location_name) lines.push({ kind: "name", text: h.location_name });
  if (f.head_local_name && h.local_name) lines.push({ kind: "local", text: h.local_name });
  if (f.head_address_line1 && h.address_line1) lines.push({ kind: "addr", text: h.address_line1 });
  if (f.head_address_line2 && h.address_line2) lines.push({ kind: "addr", text: h.address_line2 });
  const place = [f.head_city ? h.city : null, f.head_region ? subdivisionName(h.region) : null].filter(Boolean).join(", ");
  const tail = [place || null, f.head_postal_code ? h.postal_code : null].filter(Boolean).join(" ");
  if (tail) lines.push({ kind: "addr", text: tail });
  if (f.head_country && h.country) lines.push({ kind: "addr", text: countryName(h.country) });
  if (f.head_phone && h.phone) lines.push({ kind: "phone", text: h.phone });
  return lines;
}
