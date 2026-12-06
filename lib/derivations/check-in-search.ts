/**
 * Searching today's bookings on the Check in screen (D-0119). Pure, so the same rules
 * are unit-tested. Three ways in: mobile (country code fixed), name, or reference with
 * the fixed part of today's reference pre-filled, so the desk types only the number.
 */
import { nationalDigits } from "./phone";

export type CheckInMode = "mobile" | "name" | "reference";

export interface ReferenceFormat { prefix?: string | null; date?: string | null; sequenceDigits?: number | null }

/**
 * The part of every reference issued for `businessDate` (YYYY-MM-DD) that does not change:
 * prefix and date part, joined as the database joins them (`private.next_booking_reference`).
 * "BK" + MMDD on 6 Dec gives "BK-1206-".
 */
export function referenceFixedPart(fmt: ReferenceFormat | null | undefined, businessDate: string): string {
  const prefix = (fmt?.prefix ?? "BK").toUpperCase().trim();
  const [y = "", m = "", d = ""] = businessDate.split("-");
  const date = fmt?.date ?? "MMDD";
  const part = date === "none" ? "" : date === "DDMM" ? d + m : date === "YYMMDD" ? y.slice(2) + m + d : m + d;
  return [prefix, part].filter(Boolean).map((s) => s + "-").join("");
}

export interface Searchable { reference: string; person_name: string | null; phone: string | null }

/** Does this booking match what was typed in the chosen mode? An empty query matches everything. */
export function matchesBooking(b: Searchable, mode: CheckInMode, typed: string, opts: { fixed: string; countryCode: string }): boolean {
  const q = typed.trim();
  if (!q) return true;
  if (mode === "name") {
    const words = q.toLowerCase().split(/\s+/);
    const name = (b.person_name ?? "").toLowerCase();
    return words.every((w) => name.includes(w));
  }
  if (mode === "reference") {
    const ref = b.reference.toUpperCase();
    const rest = ref.startsWith(opts.fixed) ? ref.slice(opts.fixed.length) : ref;
    const t = q.toUpperCase().replace(/^-+/, "");
    if (rest.startsWith(t) || ref.includes(t)) return true;
    return /^\d+$/.test(t) && /^\d+$/.test(rest) && Number(t) === Number(rest);
  }
  // mobile: compare national digits; a masked number ("••••••3210") can only match on its last 4
  const want = nationalDigits(q, opts.countryCode);
  if (!want || !b.phone) return false;
  const masked = b.phone.includes("•");
  const have = b.phone.replace(/\D/g, "");
  if (masked) {
    const last4 = have.slice(-4);
    return want.length >= 4 ? want.endsWith(last4) || last4.startsWith(want) : last4.includes(want);
  }
  const national = nationalDigits(b.phone, opts.countryCode);
  return national.includes(want);
}
