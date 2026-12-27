import "server-only";

import { cache } from "react";
import { allRows } from "@/lib/supabase/all-rows";
import { supabaseServer } from "@/lib/supabase/server";
import type { Reason, ReasonType } from "./types";

export interface ReasonRow extends Reason { type: ReasonType; is_other: boolean; sort: number | null; location_ids: string[] | null }

/** Every active reason, in the order of the pickers: by number, then by name, Other last. The one reader of this list. */
export const listReasons = cache(async (): Promise<ReasonRow[]> => {
  const db = await supabaseServer();
  return allRows<ReasonRow>((a, b) => db.from("reasons").select("id, type, name, needs_note, is_other, sort, location_ids").is("deleted_at", null)
    .order("type").order("is_other").order("sort", { nullsFirst: false }).order("name").order("id").range(a, b));
});

/** What a picker at this {location} offers. */
export async function reasonsFor(type: ReasonType, location: string): Promise<Reason[]> {
  return (await listReasons()).filter((r) => r.type === type && (!r.location_ids || r.location_ids.includes(location))).map(({ id, name, needs_note }) => ({ id, name, needs_note }));
}
