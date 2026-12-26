import "server-only";

import { cookies } from "next/headers";
import { allRows } from "@/lib/supabase/all-rows";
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

/** The waiting areas a front desk runs (D-0139), in the location, by name. */
export async function deskHalls(counterId: string, locationId: string): Promise<{ id: string; name: string | null }[]> {
  const db = await supabaseServer();
  const { data: links } = await db.from("counter_halls").select("hall_id").eq("counter_id", counterId).limit(100);
  const ids = ((links ?? []) as { hall_id: string }[]).map((l) => l.hall_id);
  if (!ids.length) return [];
  return allRows<{ id: string; name: string | null }>((a, b) => db.from("halls").select("id, name").in("id", ids).eq("location_id", locationId).is("deleted_at", null).order("name").order("id").range(a, b));
}

/** Every front desk to waiting area link the user can read (their own {location_plural}). */
export async function deskHallLinks(): Promise<{ counter_id: string; hall_id: string }[]> {
  const db = await supabaseServer();
  return allRows<{ counter_id: string; hall_id: string }>((a, b) => db.from("counter_halls").select("counter_id, hall_id").order("counter_id").order("hall_id").range(a, b));
}
