import "server-only";

import type { DayShift } from "@/app/actions/booking";
import { bracketInputsAction } from "@/app/actions/booking";
import type { BracketInputs } from "@/lib/derivations/bracket-fill";
import { rpc } from "./rpc";

export interface DayBooking {
  id: string; reference: string; shift_id: string; provider_id: string; provider_name: string; bracket_start: string;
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
  const inputs = await Promise.all(shiftList.map((s) => bracketInputsAction(s.shift_id)));
  return {
    bookings: day.ok ? day.data.bookings : [],
    cancelled: day.ok ? day.data.cancelled_shifts : [],
    shifts: shiftList.map((s, i) => ({ ...s, inputs: inputs[i]!.ok ? (inputs[i] as { data: BracketInputs }).data : null })),
    nextDates: dates.ok ? dates.data : [],
  };
}

export interface RegisterRow {
  contact_id: string; phone: string | null; names: (string | null)[] | null; household: number; bookings: number;
  last_date: string | null; last_provider: string | null; last_location: string | null;
}
export async function registerSearch(q: string): Promise<RegisterRow[]> {
  const r = await rpc<RegisterRow[]>("register_search", { p_q: q });
  return r.ok ? r.data : [];
}
