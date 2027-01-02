import "server-only";

import type { DayShift } from "@/lib/booking/actions";
import { toBracketInputs, type RawBracketInputs } from "@/lib/booking/bracket-inputs";
import { rpc } from "@/lib/server/rpc";
import { Unreachable } from "@/lib/server/trouble";

export interface DayBooking {
  id: string; reference: string; shift_id: string; provider_id: string; provider_name: string; starts_at: string; ends_at: string;
  person_name: string | null; phone: string | null; no_mobile: boolean; source_kind: "counter" | "link";
  booked_by: string | null; created_at: string; status: string; outcome: string | null;
}
export interface CancelledShift { shift_id: string; provider_name: string; to_call: number }

/** Everything the Bookings screen shows for one date, read in parallel (07 speed rules). */
export async function bookingsScreen(locationId: string, date: string) {
  const [day, shifts, dates] = await Promise.all([
    rpc<{ bookings: DayBooking[]; cancelled_shifts: CancelledShift[] }>("bookings_for_day", { p_location_id: locationId, p_date: date }),
    rpc<DayShift[]>("booking_day", { p_location_id: locationId, p_date: date }),
    rpc<string[]>("shift_dates", { p_location_id: locationId, p_from: date, p_count: 5 }),
  ]);
  const shiftList = shifts.ok ? shifts.data : [];
  // One trip for every shift's forecast inputs, not one per shift (v6.1 §13.4).
  const many = shiftList.length ? await rpc<RawBracketInputs[]>("bracket_inputs_many", { p_shift_ids: shiftList.map((s) => s.shift_id) }) : null;
  const inputs = shiftList.map((_, i) => (many?.ok && many.data[i] ? toBracketInputs(many.data[i]!) : null));
  return {
    bookings: day.ok ? day.data.bookings : [],
    cancelled: day.ok ? day.data.cancelled_shifts : [],
    shifts: shiftList.map((s, i) => ({ ...s, inputs: inputs[i] ?? null })),
    nextDates: dates.ok ? dates.data : [],
  };
}

export interface RegisterRow {
  contact_id: string; phone: string | null; names: (string | null)[] | null; household: number; bookings: number;
  last_date: string | null; last_provider: string | null; last_location: string | null;
}
export async function registerSearch(q: string): Promise<RegisterRow[]> {
  const r = await rpc<RegisterRow[]>("register_search", { p_q: q });
  if (r.ok) return r.data;
  if (r.code === "unreachable") throw new Unreachable();
  if (r.code === "unexpected") throw new Error("The register could not be read.");
  return [];
}
