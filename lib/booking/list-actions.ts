"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { LIST_MAX, parseBookingList, type CheckedRow, type ListRow } from "@/lib/booking/list";
import { sourceCounter } from "@/lib/booking/source-counter";
import { loadShell } from "@/lib/context/shell";
import { phoneCodeOf } from "@/lib/context/types";
import { kickOutbox } from "@/lib/jobs/auth";
import { createT } from "@/lib/labels/format";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";
import { readUpload } from "@/lib/server/upload";

/** {Booking_plural} from a list (D-0387). The sheet is read in memory; its rows live in the browser until staff confirm. */

export type ListState =
  | { step: "start"; error?: string; at?: number }
  | { step: "checked"; rows: ListRow[]; checked: CheckedRow[]; /** The rows had changed when staff confirmed. */ changed?: boolean; at: number };

const Row = z.object({ row: z.number().int().positive(), phone: z.string().max(200), name: z.string().max(200), date: z.string().max(200), provider: z.string().max(200), shift: z.string().max(200) });

export async function checkListAction(_: ListState, f: FormData): Promise<ListState> {
  const refuse = async (code: string): Promise<ListState> => ({ step: "start", error: (await failWith(code)).error, at: Date.now() });
  const location = z.uuid().safeParse(f.get("location_id"));
  const shell = await loadShell();
  if (!location.success || shell.kind !== "tenant") return refuse("invalid_value");
  // Asked before the file is opened; the database asks again.
  if (!(shell.ctx.user.isSuperAdmin || shell.ctx.permissions.has("bookings.create"))) return refuse("forbidden");
  const sheet = await readUpload(f.get("file"));
  if (!sheet.ok) return refuse(sheet.code);
  const t = createT(shell.ctx.labels);
  const parsed = parseBookingList(sheet.table, phoneCodeOf(shell.ctx), { provider: t("{Provider}"), shift_start: t("{Shift} start") }, shell.ctx.clock.dateFormat === "MM/DD/YY");
  if (!parsed.ok) {
    const said = await refuse(parsed.problem === "too_many" ? "list_too_long" : `upload_${parsed.problem}`);
    const word = { mobile: "Mobile", name: "Name", date: "Date", provider: t("{Provider}"), shift_start: t("{Shift} start") };
    return said.step === "start" && parsed.columns?.length ? { ...said, error: `${said.error} (${parsed.columns.map((c) => word[c]).join(", ")})` } : said;
  }
  const r = await rpc<CheckedRow[]>("check_booking_list", { p_location_id: location.data, p_rows: parsed.rows });
  return r.ok ? { step: "checked", rows: parsed.rows, checked: r.data, at: Date.now() } : refuse(r.code);
}

export async function bookListAction(input: { cid: string; locationId: string; rows: ListRow[]; consent: boolean }): Promise<
  { ok: true; listId: string } | { ok: false; error: string } | { ok: false; checked: CheckedRow[] }> {
  const v = z.object({ cid: z.uuid(), locationId: z.uuid(), rows: z.array(Row).min(1).max(LIST_MAX), consent: z.boolean() }).safeParse(input);
  if (!v.success) return { ok: false, error: (await failWith("invalid_value")).error! };
  const r = await rpc<{ ok: true; list_id: string } | { ok: false; rows: CheckedRow[] }>("book_list", {
    p_client_event_id: v.data.cid, p_location_id: v.data.locationId, p_rows: v.data.rows, p_consent: v.data.consent, p_counter_id: await sourceCounter(v.data.locationId),
  });
  if (!r.ok) return { ok: false, error: (await failWith(r.code)).error! };
  if (!r.data.ok) return { ok: false, checked: r.data.rows };
  kickOutbox();
  revalidatePath("/bookings");
  return { ok: true, listId: r.data.list_id };
}

export async function markListSentAction(bookingId: string, sent: boolean): Promise<{ ok: boolean; error?: string }> {
  if (!z.uuid().safeParse(bookingId).success) return failWith("not_found").then((x) => ({ ok: false, error: x.error }));
  const r = await rpc("mark_list_sent", { p_client_event_id: randomUUID(), p_booking_id: bookingId, p_sent: sent === true });
  return r.ok ? { ok: true } : { ok: false, error: (await failWith(r.code)).error };
}
