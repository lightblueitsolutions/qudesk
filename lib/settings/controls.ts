/**
 * How a settings row is edited when its registry type is `json` (D-0141): a settings row never
 * shows raw JSON or an enum key. Each JSON setting shown on a settings screen has a control
 * here; a unit test proves every such row is covered.
 */

export const COUNTER_TYPE_KEYS = ["front_desk", "service", "touchpoint", "pipeline", "display"] as const;

export type Control =
  /** A list of option keys, one switch each. `allValue` is the stored value meaning "every option". */
  | { kind: "multi"; options: readonly string[]; allValue?: string; min: number }
  /** An object of on/off flags, one switch each. */
  | { kind: "flags"; options: readonly string[] }
  /** The {booking_ref} format: prefix, date part, sequence digits. */
  | { kind: "ref_format" };

export const CONTROLS: Readonly<Record<string, Control>> = {
  "counters.create_types": { kind: "multi", options: COUNTER_TYPE_KEYS, allValue: "all_types", min: 1 },
  "languages.visitor": { kind: "multi", options: ["en", "ml"], min: 1 },
  "notifications.channels": { kind: "flags", options: ["email", "push", "sms", "whatsapp"] },
  "booking.reference_format": { kind: "ref_format" },
};

/** Which options are on for a stored multi value. */
export function multiSelected(c: Extract<Control, { kind: "multi" }>, v: unknown): string[] {
  if (c.allValue !== undefined && (v === c.allValue || v === null || v === undefined)) return [...c.options];
  if (!Array.isArray(v)) return [];
  return c.options.filter((o) => v.includes(o));
}

/** The value to store for the options that are on: the "all" value when every one is on. */
export function multiValue(c: Extract<Control, { kind: "multi" }>, selected: readonly string[]): unknown {
  const on = c.options.filter((o) => selected.includes(o));
  if (c.allValue !== undefined && on.length === c.options.length) return c.allValue;
  return on;
}

export function flagsValue(c: Extract<Control, { kind: "flags" }>, v: unknown): Record<string, boolean> {
  const src = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  return Object.fromEntries(c.options.map((o) => [o, src[o] === true]));
}

export const REF_DATE_PARTS = ["MMDD", "DDMM", "YYMMDD", "none"] as const;
export interface RefFormat { prefix: string; date: (typeof REF_DATE_PARTS)[number]; sequenceDigits: number }

export function refFormat(v: unknown): RefFormat {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const date = REF_DATE_PARTS.includes(o.date as RefFormat["date"]) ? (o.date as RefFormat["date"]) : "MMDD";
  const digits = Math.min(6, Math.max(2, Number(o.sequenceDigits) || 3));
  return { prefix: typeof o.prefix === "string" ? o.prefix.toUpperCase().slice(0, 6) : "BK", date, sequenceDigits: digits };
}

/** What a reference looks like, matching private.next_booking_ref: PREFIX-DATE-SEQ. */
export function refExample(f: RefFormat, day: Date, n = 1): string {
  const p = (x: number, w = 2) => String(x).padStart(w, "0");
  const dd = p(day.getDate()), mm = p(day.getMonth() + 1), yy = p(day.getFullYear() % 100);
  const date = f.date === "DDMM" ? dd + mm : f.date === "YYMMDD" ? yy + mm + dd : f.date === "none" ? "" : mm + dd;
  return [f.prefix.toUpperCase(), date, String(n).padStart(f.sequenceDigits, "0")].filter(Boolean).join("-");
}
