/**
 * {Booking_plural} from a list (D-0387): reads the rows of a sheet and says in words what is wrong with one. Pure and
 * unit-tested; the database checks every row itself and decides.
 */
import { toE164 } from "@/lib/derivations/phone";
import { normaliseHeader, pad } from "@/lib/shifts/sheet";

export const LIST_MAX = 200;
/** The columns of the sheet. Each may also be written in the company's own words (see `aliases`). */
export const LIST_COLUMNS = ["mobile", "name", "date", "provider", "shift_start"] as const;
export type ListColumn = (typeof LIST_COLUMNS)[number];
export const LIST_REQUIRED: readonly ListColumn[] = ["mobile", "name", "date", "provider"];

/** One row as it goes to the database; `row` is its number in the sheet, `phone` in full form when it could be read. */
export interface ListRow { row: number; phone: string; name: string; date: string; provider: string; shift: string }
export interface CheckedRow { row: number; problems: string[]; shift_id: string | null; starts_at: string | null; ends_at: string | null }

/** A mobile as people type it: with or without the country code, zeros, spaces and signs. Never cut to fit. */
export function listMobile(raw: string, countryCode: string): string {
  const typed = raw.trim();
  let d = typed.replace(/\D/g, "");
  if (/[^\d\s+().-]/.test(typed) || !d) return typed;
  if (typed.startsWith("+") || typed.startsWith("00")) {
    const e = `+${d.replace(/^00/, "")}`;
    const cc = countryCode.replace(/\D/g, "");
    return e.startsWith(countryCode) ? toE164(d.replace(/^00/, "").slice(cc.length).replace(/^0+/, ""), countryCode) ?? typed : e;
  }
  d = d.replace(/^0+/, "");
  const cc = countryCode.replace(/\D/g, "");
  return toE164(d, countryCode) ?? (d.startsWith(cc) ? toE164(d.slice(cc.length), countryCode) : null) ?? typed;
}

/**
 * A day as people type it, as YYYY-MM-DD: day first, or month first where the company writes dates that way, with two or
 * four digits for the year and a time behind it at most. Anything else stays as it is, and the database refuses it.
 */
export function listDay(raw: string, monthFirst = false): string {
  const s = raw.trim();
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ]\d{1,2}:.*)?$/);
  const other = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:,? \d{1,2}:.*)?$/);
  if (!iso && !other) return s;
  const [y, m, d] = iso ? [iso[1]!, iso[2]!, iso[3]!] : [other![3]!.padStart(4, "20"), other![monthFirst ? 1 : 2]!, other![monthFirst ? 2 : 1]!];
  const day = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return day.getUTCMonth() === Number(m) - 1 && day.getUTCDate() === Number(d) ? `${y}-${pad(Number(m))}-${pad(Number(d))}` : s;
}

function cell(v: unknown, column: ListColumn, monthFirst: boolean): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return column === "shift_start" ? `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}` : `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  if (typeof v === "number" && column === "shift_start" && v >= 0 && v < 1) { const m = Math.round(v * 1440); return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; }
  const s = String(v).trim();
  if (column === "date") return listDay(s, monthFirst);
  if (column === "shift_start") {
    const m = s.match(/^(\d{1,2})[:.](\d{2})(?::\d{2})?\s*(am|pm)?$/i) ?? s.match(/^(\d{1,2})()\s*(am|pm)$/i);
    if (m) {
      const h = Number(m[1]) % (m[3] ? 12 : 24) + (m[3]?.toLowerCase() === "pm" ? 12 : 0);
      return `${pad(h)}:${m[2] || "00"}`;
    }
  }
  return s;
}

export type ListParse = { ok: true; rows: ListRow[] } | { ok: false; problem: "empty" | "missing_columns" | "column_twice" | "too_many"; columns?: ListColumn[] };

/** First row is the header. `aliases` maps the company's own words, such as its word for provider, to a column. */
export function parseBookingList(table: unknown[][], countryCode: string, aliases: Partial<Record<ListColumn, string>> = {}, monthFirst = false): ListParse {
  const filled = table.map((r, i) => ({ r, row: i + 1 })).filter(({ r }) => r.some((c) => c !== null && c !== undefined && String(c).trim() !== ""));
  if (filled.length < 2) return { ok: false, problem: "empty" };
  const names = new Map<string, ListColumn>(LIST_COLUMNS.map((c) => [c, c]));
  for (const [c, word] of Object.entries(aliases)) if (word) names.set(normaliseHeader(word), c as ListColumn);
  const header = filled[0]!.r.map((h) => names.get(normaliseHeader(h)) ?? null);
  const missing = LIST_REQUIRED.filter((c) => !header.includes(c));
  if (missing.length) return { ok: false, problem: "missing_columns", columns: missing };
  const twice = LIST_COLUMNS.filter((c) => header.indexOf(c) !== header.lastIndexOf(c));
  if (twice.length) return { ok: false, problem: "column_twice", columns: twice };
  const body = filled.slice(1);
  if (body.length > LIST_MAX) return { ok: false, problem: "too_many" };
  return { ok: true, rows: body.map(({ r, row }) => {
    const at = (c: ListColumn) => { const i = header.indexOf(c); return i < 0 ? "" : cell(r[i], c, monthFirst).slice(0, 200); };
    return { row, phone: listMobile(at("mobile"), countryCode), name: at("name"), date: at("date"), provider: at("provider"), shift: at("shift_start") };
  }) };
}

/** What each problem of private.check_list means, in the company's words. */
export const LIST_PROBLEMS: Record<string, string> = {
  phone_missing: "The mobile number is missing.",
  phone: "The mobile number is not complete.",
  name_missing: "The name is missing.",
  name_long: "The name is longer than 80 letters.",
  date: "The date is missing or cannot be read. Write it as {example}.",
  date_past: "The date is over.",
  provider: "No {provider} with this name works here.",
  provider_twice: "Two {provider_plural} have this name.",
  shift: "The start time cannot be read. Write it as 09:00.",
  shift_none: "The {provider} has no {shift} on this date, or none that starts at this time.",
  shift_which: "The {provider} has more than one {shift} on this date. Write when it starts.",
  shift_late: "It is too late to book this {shift}.",
  shift_full: "The {shift} is full.",
  repeated: "The same {person} is on the list twice for this {shift}.",
  booked: "This {person} is already booked for this {shift}.",
};
