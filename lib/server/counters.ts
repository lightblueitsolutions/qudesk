import "server-only";

import { cookies } from "next/headers";
import { supabaseServer } from "@/lib/supabase/server";

export interface MyCounter { id: string; name: string; number: number; type: string; assigned: boolean }

/** Counters the user may work today at a location (03 §1.5), via my_counters. */
export async function myCounters(locationId: string): Promise<MyCounter[]> {
  const db = await supabaseServer();
  const { data } = await db.rpc("my_counters", { p_location_id: locationId });
  return (data ?? []) as MyCounter[];
}

/** The counter chosen today at this location (qd_counter cookie), if still allowed. */
export async function chosenCounter(locationId: string, list: MyCounter[]): Promise<MyCounter | null> {
  const v = (await cookies()).get("qd_counter")?.value ?? "";
  const [loc, id] = v.split(":");
  if (loc !== locationId) return null;
  return list.find((c) => c.id === id) ?? null;
}
