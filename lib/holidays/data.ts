import "server-only";

import { cache } from "react";
import { rpc } from "@/lib/server/rpc";
import { listFailed } from "@/lib/server/trouble";

export interface HolidayRow {
  id: string; name: string; starts_on: string; ends_on: string; repeats_yearly: boolean; repeat_until: string | null;
  location_ids: string[]; all_locations: boolean; past: boolean; /** Its first day is over. */ started: boolean; over: boolean; may_change: boolean; planned: number;
}

/** The days a {location} is closed: the one helper every screen asks (v8.1 §8.11, D-0460). */
export const closedDays = cache(async (location: string, from: string, to: string): Promise<{ date: string; name: string }[]> => {
  const r = await rpc<{ date: string; name: string }[]>("closed_days", { p_location_id: location, p_from: from, p_to: to });
  if (!r.ok) throw listFailed(r.code);
  return r.data;
});

export const listHolidays = cache(async (): Promise<HolidayRow[]> => {
  const r = await rpc<HolidayRow[]>("list_holidays");
  if (!r.ok) throw listFailed(r.code);
  return r.data;
});
