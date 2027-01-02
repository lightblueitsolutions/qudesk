import "server-only";

import { randomUUID } from "node:crypto";
import { rpc } from "@/lib/server/rpc";
import { SLIP_SWITCHES } from "@/lib/print/slip-fields";
import { RECORD_KEYS, type RecordLevel } from "@/lib/settings/record-keys";
import { supabaseServer } from "@/lib/supabase/server";
import { allRows } from "@/lib/supabase/all-rows";

/**
 * The settings of one record (05: one {counter}, {counter_type.pipeline}, {provider}, TV or {user}), edited on the form
 * of that record. The form sends each value beside the one it showed, and only a changed one is written: every write
 * is one checked and audited set_setting call.
 */
type Read = (f: FormData, field: string) => unknown;
const flag: Read = (f, k) => f.getAll(k).includes("true");
/** Every setting that is not a plain switch. */
const READ: Partial<Record<(typeof RECORD_KEYS)[RecordLevel][number], Read>> = {
  // Anything but a whole number goes on as typed, and the server refuses it.
  "pipeline.ready_on_tv_minutes": (f, k) => { const v = String(f.get(k) ?? "").trim(); return /^\d{1,3}$/.test(v) ? Number(v) : v; },
  "print.slip_template": (f, k) => Object.fromEntries(SLIP_SWITCHES.map((x) => [x, f.getAll(`${k}.${x}`).includes("true")])),
  "print.slip_instructions": (f, k) => String(f.get(k) ?? "").replace(/\r\n/g, "\n").trim().slice(0, 300),
};

export async function saveRecordSettings(level: RecordLevel, id: string, f: FormData): Promise<string | null> {
  for (const key of RECORD_KEYS[level]) {
    const read = READ[key] ?? flag;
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
export async function recordSettings(level: RecordLevel, ids: string[]): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>();
  if (!ids.length) return out;
  const db = await supabaseServer();
  const rows = await allRows<{ scope_id: string; key: string; value: unknown }>((a, b) =>
    db.from("settings").select("scope_id, key, value").eq("level", level).in("scope_id", ids).in("key", [...RECORD_KEYS[level]]).order("scope_id").order("key").range(a, b));
  for (const r of rows) out.set(r.scope_id, { ...out.get(r.scope_id), [r.key]: r.value });
  return out;
}
