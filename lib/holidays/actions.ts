"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/lib/admin/actions";
import { messageFor } from "@/lib/server/errors";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";
import { readUpload } from "@/lib/server/upload";
import { appliesFrom } from "@/lib/settings/applies";
import { MOST_HOLIDAYS, parseHolidaySheet, type HolidayRecord } from "./sheet";

/** Holidays (v8.1 §8.11, D-0460). The database checks everything again, makes and removes the shifts, and audits. */

const uuid = z.uuid();
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? String(f.get(k)).trim() : "");
const cidOf = (f: FormData) => { const v = uuid.safeParse(f.get("cid")); return v.success ? v.data : randomUUID(); };
const changed = () => { revalidatePath("/settings/holidays"); revalidatePath("/shifts"); };
const done = (): ActionState => { changed(); return { ok: true, at: Date.now() }; };

export async function saveHolidayAction(_: ActionState, f: FormData): Promise<ActionState> {
  const applies = appliesFrom(f);
  const p = z.object({ name: z.string().min(1).max(80), starts_on: z.iso.date(), ends_on: z.union([z.literal(""), z.iso.date()]) })
    .safeParse({ name: str(f, "name"), starts_on: str(f, "starts_on"), ends_on: str(f, "ends_on") });
  if (!applies) return failWith("invalid_setting");
  if (!p.success) return failWith(p.error.issues[0]?.path[0] === "name" ? "invalid_name" : "invalid_date");
  const id = str(f, "id") || null;
  if (id && !uuid.safeParse(id).success) return failWith("not_found");
  const r = await rpc("save_holiday", { p_client_event_id: cidOf(f), p_holiday_id: id, p: { ...p.data, repeats_yearly: f.getAll("repeats_yearly").includes("true"), ...applies } });
  return r.ok ? done() : failWith(r.code);
}

export async function removeHolidayAction(_: ActionState, f: FormData): Promise<ActionState> {
  const id = uuid.safeParse(str(f, "id"));
  if (!id.success) return failWith("not_found");
  const r = await rpc("remove_holiday", { p_client_event_id: cidOf(f), p_holiday_id: id.data });
  return r.ok ? done() : failWith(r.code);
}

export async function copyHolidaysAction(_: ActionState, f: FormData): Promise<ActionState> {
  const year = z.coerce.number().int().min(2020).max(2100).safeParse(str(f, "year"));
  if (!year.success) return failWith("invalid_date");
  const r = await rpc<{ copied: number; skipped: number }>("copy_holidays", { p_client_event_id: cidOf(f), p_year: year.data });
  if (!r.ok) return failWith(r.code);
  if (!r.data.copied) return failWith("no_holidays_to_copy");
  const there = r.data.skipped ? ` ${r.data.skipped} ${r.data.skipped === 1 ? "was" : "were"} on the list already.` : "";
  return { ...done(), note: `Copied ${r.data.copied}.${there} Check the dates: some move from year to year.` };
}

export interface HolidayImportState extends ActionState {
  problems?: { row: number; column: string | null; problem: string }[];
  /** The rows of the file, looked at and not saved yet. */
  rows?: HolidayRecord[];
  saved?: number;
}

/** First the file is only looked at; the rows then come back with "confirm" and are saved. */
export async function importHolidaysAction(_: HolidayImportState, f: FormData): Promise<HolidayImportState> {
  let rows: HolidayRecord[];
  const confirmed = str(f, "rows");
  if (confirmed) {
    let given: unknown;
    try { given = JSON.parse(confirmed); } catch { given = null; }
    const p = z.array(z.partialRecord(z.enum(["name", "starts_on", "ends_on", "repeats", "applies_to"]), z.string().max(2000))).min(1).max(MOST_HOLIDAYS).safeParse(given);
    if (!p.success) return failWith("empty_upload");
    rows = p.data;
  } else {
    const file = await readUpload(f.get("file"));
    if (!file.ok) return failWith(file.code);
    const sheet = parseHolidaySheet(file.table);
    if (!sheet.ok) return { ...(await failWith(`upload_${sheet.problem}`)), problems: sheet.columns?.map((c) => ({ row: 1, column: c, problem: "missing_column" })) };
    rows = sheet.rows;
  }
  const r = await rpc<{ ok: boolean; saved?: number; errors?: HolidayImportState["problems"] }>("import_holidays", { p_client_event_id: cidOf(f), p_rows: rows, p_check: !confirmed });
  if (!r.ok) return failWith(r.code);
  // Rows are counted from the header, so data row 1 is sheet row 2.
  if (!r.data.ok) return { ok: false, at: Date.now(), error: messageFor("upload_rejected"), problems: (r.data.errors ?? []).map((e) => ({ ...e, row: e.row + 1 })) };
  if (!confirmed) return { at: Date.now(), rows };
  changed();
  return { ok: true, at: Date.now(), saved: r.data.saved };
}
