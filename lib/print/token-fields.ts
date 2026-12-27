/**
 * What an 80 mm print shows (05 #59, owner changes D-0125 and D-0126): the letterhead (its own list since D-0463) and the
 * lines of the {token}, with the {location}'s own text at the top and the bottom. The lines and the text are one JSON value
 * per location; "all_fields_on" (the original default) or an object. Missing or unknown keys fall back to DEFAULTS.
 */
import { subdivisionName } from "@/lib/regions/subdivisions";
import { LETTERHEAD, letterheadOf, type Letterhead } from "./letterhead";

export const BODY_SWITCHES = ["provider", "counter", "hall", "booked", "time", "ahead"] as const;
export type BodySwitch = (typeof BODY_SWITCHES)[number];
export const TEXT_MAX = 300;

export type TokenFields = Letterhead & Record<BodySwitch, boolean> & { header: string; footer: string };

export const DEFAULTS: TokenFields = {
  ...LETTERHEAD,
  provider: true, counter: true, hall: true, booked: true, time: true, ahead: true,
  header: "", footer: "",
};

export function tokenFieldsOf(v: unknown): TokenFields {
  const out = { ...DEFAULTS, ...letterheadOf(v) };
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  const o = v as Record<string, unknown>;
  for (const k of BODY_SWITCHES) if (typeof o[k] === "boolean") out[k] = o[k] as boolean;
  for (const k of ["header", "footer"] as const) if (typeof o[k] === "string") out[k] = String(o[k]).slice(0, TEXT_MAX);
  return out;
}

/** The location details a receipt head can show (from print_head). */
export interface HeadData {
  organisation_name: string; organisation_logo: string | null; location_logo: string | null; location_name: string; local_name: string | null;
  address_line1: string | null; address_line2: string | null; city: string | null; region: string | null; postal_code: string | null;
  country: string | null; phone: string | null;
  address_line3?: string | null; email?: string | null; support_name?: string | null; support_phone?: string | null; support_email?: string | null;
}

export interface HeadLine { kind: "org" | "name" | "local" | "addr" | "phone"; text: string }

/** The text lines of the head, in print order, after the switches (logos are separate). */
export function headLines(h: HeadData, f: Letterhead, countryName: (code: string) => string): HeadLine[] {
  const lines: HeadLine[] = [];
  if (f.head_organisation && h.organisation_name) lines.push({ kind: "org", text: h.organisation_name });
  if (f.head_location_name && h.location_name) lines.push({ kind: "name", text: h.location_name });
  if (f.head_local_name && h.local_name) lines.push({ kind: "local", text: h.local_name });
  if (f.head_address_line1 && h.address_line1) lines.push({ kind: "addr", text: h.address_line1 });
  if (f.head_address_line2 && h.address_line2) lines.push({ kind: "addr", text: h.address_line2 });
  if (f.head_address_line3 && h.address_line3) lines.push({ kind: "addr", text: h.address_line3 });
  const place = [f.head_city ? h.city : null, f.head_region ? subdivisionName(h.region) : null].filter(Boolean).join(", ");
  const tail = [place || null, f.head_postal_code ? h.postal_code : null].filter(Boolean).join(" ");
  if (tail) lines.push({ kind: "addr", text: tail });
  if (f.head_country && h.country) lines.push({ kind: "addr", text: countryName(h.country) });
  if (f.head_phone && h.phone) lines.push({ kind: "phone", text: h.phone });
  if (f.head_email && h.email) lines.push({ kind: "addr", text: h.email });
  for (const text of f.head_lines) lines.push({ kind: "addr", text });
  return lines;
}

/** The text lines of the foot: the letterhead's own, then whom to ask for help. */
export function footLines(h: HeadData, f: Letterhead, phone: (e164: string) => string): string[] {
  const support = [h.support_name, h.support_phone ? phone(h.support_phone) : null, h.support_email].filter(Boolean).join(" · ");
  return [...f.foot_lines, ...(f.foot_support && support ? [support] : [])];
}
