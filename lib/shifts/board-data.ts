import "server-only";

import { allRows, allRowsOf } from "@/lib/supabase/all-rows";
import { supabaseServer } from "@/lib/supabase/server";
import { addDays, boardSlots, usualCounters, type Slot, type SlotCaps } from "@/lib/shifts/board";
import { closedDays } from "@/lib/holidays/data";
import { listCounters, listPatterns, listProviders, listShifts } from "@/lib/setup/data";

export interface BoardShift {
  id: string; providerId: string; counterId: string; hallId: string; date: string; start: string; end: string;
  booked: number; caps: Record<string, string | number | null>;
}

export interface ShiftBoardData {
  dayStartHour: number;
  slots: Slot[];
  /** How many shift times the tenant saved for this location (0 means the rows are suggested). */
  savedTimes: number;
  shifts: BoardShift[];
  providers: { id: string; name: string; usual: string | null }[];
  counters: { id: string; name: string }[];
  closed: string[];
}

/** The location's named shift times (D-0123), earliest first. */
export type ShiftTimeRow = { id: string; name: string; start_time: string; end_time: string } & SlotCaps;
export async function listShiftTimes(locationId: string): Promise<ShiftTimeRow[]> {
  const db = await supabaseServer();
  return allRows<ShiftTimeRow>((a, b) => db.from("shift_times")
    .select("id, name, start_time, end_time, prebook_cap, prebook_block, walkin_cap, walkin_block, online_cap, online_block")
    .eq("location_id", locationId).is("deleted_at", null).order("start_time").order("end_time").order("id").range(a, b));
}

/** The location's wall-clock "HH:MM" for a stored instant. */
const hhmmIn = (tz: string) => {
  const f = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz });
  return (iso: string) => f.format(new Date(iso)).replace(/^24/, "00");
};

/**
 * One read for the Shifts board (D-0122): the days shown, the shift times the location
 * uses (patterns plus the last four weeks), who may work here, the service counters and
 * how many live bookings each shift holds (a shift with bookings is not dragged).
 */
export async function shiftBoard(locationId: string, tz: string, dayStartHour: number, from: string, to: string): Promise<ShiftBoardData> {
  const [shifts, recent, counters, { rows: providers, locations }, patterns, closed, saved] = await Promise.all([
    listShifts(locationId, from, to), listShifts(locationId, addDays(from, -28), addDays(from, -1)), listCounters(locationId),
    listProviders(), listPatterns(locationId), closedDays(locationId, from, to), listShiftTimes(locationId),
  ]);
  const hhmm = hhmmIn(tz);
  const service = counters.filter((c) => c.type === "service");
  const here = providers.filter((p) => (locations.get(p.id) ?? []).includes(locationId));

  const booked = new Map<string, number>();
  if (shifts.length) {
    const db = await supabaseServer();
    const data = await allRowsOf<{ shift_id: string }>(shifts.map((s) => s.id), (part, a, b) => db.from("bookings").select("shift_id").in("shift_id", part).eq("status", "booked").order("id").range(a, b));
    for (const b of data) booked.set(b.shift_id, (booked.get(b.shift_id) ?? 0) + 1);
  }

  const history: Slot[] = [
    ...patterns.map((p) => ({ start: p.start_time, end: p.end_time })),
    ...recent.map((s) => ({ start: hhmm(s.starts_at), end: hhmm(s.ends_at) })),
  ];
  const onScreen = shifts.map((s) => ({ start: hhmm(s.starts_at), end: hhmm(s.ends_at) }));
  const usual = usualCounters([...patterns, ...recent, ...shifts].map((s) => ({ providerId: s.provider_id, counterId: s.counter_id })));

  return {
    dayStartHour,
    slots: boardSlots(saved.map(({ id, name, start_time, end_time, ...caps }) => ({ id, name, start: start_time, end: end_time, caps })), onScreen, history, undefined, dayStartHour),
    savedTimes: saved.length,
    shifts: shifts.map((s) => ({
      id: s.id, providerId: s.provider_id, counterId: s.counter_id, hallId: s.hall_id, date: s.business_date,
      start: hhmm(s.starts_at), end: hhmm(s.ends_at), booked: booked.get(s.id) ?? 0,
      caps: {
        prebook_cap: s.prebook_cap, prebook_block: s.prebook_block, walkin_cap: s.walkin_cap, walkin_block: s.walkin_block,
        online_cap: s.online_cap, online_block: s.online_block, overrun_minutes: s.overrun_minutes,
      },
    })),
    providers: here.map((p) => ({ id: p.id, name: p.name, usual: usual.get(p.id) ?? null })),
    counters: service.map((c) => ({ id: c.id, name: c.name })),
    closed: closed.map((c) => c.date),
  };
}
