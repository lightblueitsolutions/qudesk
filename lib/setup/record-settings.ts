import "server-only";

import { randomUUID } from "node:crypto";
import { rpc } from "@/lib/server/rpc";
import { SLIP_SWITCHES } from "@/lib/print/slip-fields";
import { supabaseServer } from "@/lib/supabase/server";
import { allRows } from "@/lib/supabase/all-rows";

/**
 * The settings of one {counter} or one {counter_type.pipeline} (05, levels Counter and Pipeline), edited on the form
 * of that record. The form sends each value beside the one it showed, and only a changed one is written: every write
 * is one checked and audited set_setting call.
 */
type Read = (f: FormData, field: string) => unknown;
const flag: Read = (f, k) => f.getAll(k).includes("true");
const SETTINGS = {
  counter: { "touchpoint.can_book": flag, "counters.reprint_allowed": flag, "counters.auto_print": flag },
  pipeline: {
    "print.slip_template": (f, k) => Object.fromEntries(SLIP_SWITCHES.map((x) => [x, f.getAll(`${k}.${x}`).includes("true")])),
    "print.slip_shows_stage_durations": flag,
    "print.slip_instructions": (f, k) => String(f.get(k) ?? "").replace(/\r\n/g, "\n").trim().slice(0, 300),
  },
} satisfies Record<string, Record<string, Read>>;

export async function saveRecordSettings(level: keyof typeof SETTINGS, id: string, f: FormData): Promise<string | null> {
  for (const [key, read] of Object.entries(SETTINGS[level]) as [string, Read][]) {
    const was = f.get(`was:${key}`);
    if (typeof was !== "string") continue; // the form did not show it
    const value = read(f, key);
    if (JSON.stringify(value) === was) continue;
    const r = await rpc("set_setting", { p_client_event_id: randomUUID(), p_level: level, p_scope_id: id, p_key: key, p_value: value });
    if (!r.ok) return r.code;
  }
  return null;
}

/** The stored settings of these records: record id, then key. */
export async function recordSettings(level: keyof typeof SETTINGS, ids: string[]): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>();
  if (!ids.length) return out;
  const db = await supabaseServer();
  const rows = await allRows<{ scope_id: string; key: string; value: unknown }>((a, b) =>
    db.from("settings").select("scope_id, key, value").eq("level", level).in("scope_id", ids).in("key", Object.keys(SETTINGS[level])).order("scope_id").order("key").range(a, b));
  for (const r of rows) out.set(r.scope_id, { ...out.get(r.scope_id), [r.key]: r.value });
  return out;
}
