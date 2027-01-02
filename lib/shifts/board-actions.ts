"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { pickedSchema } from "@/lib/reasons/schema";
import { formatText, GENERIC_LABELS } from "@/lib/labels/format";
import { loadShell } from "@/lib/context/shell";
import { messageFor } from "@/lib/server/errors";
import { rpc } from "@/lib/server/rpc";

/**
 * Confirms the changes made on the Shifts board (D-0122). Each change goes through the same
 * checked database functions as Settings, Shifts and the sheet upload: `save_shift` (which
 * checks `shifts.manage`, the location, overlaps and closed dates, and audits) and
 * `cancel_shift` (reason required). One change failing does not undo the others; the board
 * keeps the failed ones pending with their reason.
 */

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const cap = z.union([z.string(), z.number(), z.null()]).optional();
const Change = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("add"), cid: z.uuid(), providerId: z.uuid(), counterId: z.uuid(), date: z.iso.date(), start: time, end: time,
    caps: z.object({ prebook_cap: cap, prebook_block: cap, walkin_cap: cap, walkin_block: cap, online_cap: cap, online_block: cap }).partial().optional(),
  }),
  z.object({
    op: z.literal("move"), cid: z.uuid(), shiftId: z.uuid(), providerId: z.uuid(), counterId: z.uuid(), hallId: z.uuid().nullable(),
    date: z.iso.date(), start: time, end: time,
    caps: z.object({
      prebook_cap: cap, prebook_block: cap, walkin_cap: cap, walkin_block: cap, online_cap: cap, online_block: cap, overrun_minutes: cap,
    }).partial(),
  }),
  z.object({ op: z.literal("cancel"), cid: z.uuid(), shiftId: z.uuid() }),
]);
const Plan = z.object({ locationId: z.uuid(), reason: pickedSchema, changes: z.array(Change).min(1).max(200) });
export type BoardChange = z.infer<typeof Change>;

export interface PlanResult { ok: boolean; error?: string; results: { cid: string; ok: boolean; error?: string }[] }

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export async function applyShiftPlanAction(input: unknown): Promise<PlanResult> {
  const shell = await loadShell();
  const labels = shell.kind === "tenant" ? shell.ctx.labels : GENERIC_LABELS;
  const say = (code: string) => formatText(messageFor(code), labels);
  const parsed = Plan.safeParse(input);
  if (!parsed.success) return { ok: false, error: say("invalid_setting"), results: [] };
  const { locationId, reason, changes } = parsed.data;
  if (changes.some((c) => c.op === "cancel") && !reason.id && reason.note.length < 3) return { ok: false, error: say("reason_required"), results: [] };

  const results: PlanResult["results"] = [];
  // Cancellations first, so a slot or counter they free can be taken by an add in the same plan.
  const ordered = [...changes].sort((a, b) => Number(a.op !== "cancel") - Number(b.op !== "cancel"));
  for (const c of ordered) {
    const r = c.op === "cancel"
      ? await rpc("cancel_shift", { p_client_event_id: c.cid, p_shift_id: c.shiftId, p_reason: reason.note, p_reason_id: reason.id })
      : await rpc("save_shift", {
        p_client_event_id: c.cid, p_location_id: locationId, p_shift_id: c.op === "move" ? c.shiftId : null,
        p: {
          date: c.date, start: c.start, end: c.end, provider_id: c.providerId, counter_id: c.counterId,
          hall_id: c.op === "move" ? (c.hallId ?? "") : "",
          ...Object.fromEntries(Object.entries(c.caps ?? {}).map(([k, v]) => [k, str(v)])),
        },
      });
    results.push(r.ok ? { cid: c.cid, ok: true } : { cid: c.cid, ok: false, error: say(r.code) });
  }
  revalidatePath("/shifts");
  const failed = results.filter((r) => !r.ok).length;
  return { ok: failed === 0, results };
}

// ---------------------------------------------------------------- shift times (D-0123)

const ShiftTime = z.object({
  locationId: z.uuid(), id: z.uuid().nullable(), cid: z.uuid(), name: z.string().max(40), start: time, end: time,
  prebook_cap: z.string().regex(/^\d{0,3}$/), prebook_block: z.enum(["hard", "soft"]),
  walkin_cap: z.string().regex(/^\d{0,3}$/), walkin_block: z.enum(["hard", "soft"]),
  online_cap: z.string().regex(/^\d{0,3}$/), online_block: z.enum(["hard", "soft"]),
});

/** Saves one of the location's shift times through `save_shift_time` (checks `shifts.manage`, audits). */
export async function saveShiftTimeAction(input: unknown): Promise<{ ok: boolean; error?: string }> {
  const shell = await loadShell();
  const labels = shell.kind === "tenant" ? shell.ctx.labels : GENERIC_LABELS;
  const v = ShiftTime.safeParse(input);
  if (!v.success) return { ok: false, error: formatText(messageFor("invalid_setting"), labels) };
  const { locationId, id, cid, ...p } = v.data;
  const r = await rpc("save_shift_time", { p_client_event_id: cid, p_location_id: locationId, p_shift_time_id: id, p: { ...p, name: p.name.trim() } });
  if (!r.ok) return { ok: false, error: formatText(messageFor(r.code), labels) };
  revalidatePath("/shifts");
  return { ok: true };
}

/** Deletes a shift time. Shifts already made on it keep their times and limits. */
export async function deleteShiftTimeAction(input: unknown): Promise<{ ok: boolean; error?: string }> {
  const shell = await loadShell();
  const labels = shell.kind === "tenant" ? shell.ctx.labels : GENERIC_LABELS;
  const v = z.object({ id: z.uuid(), cid: z.uuid() }).safeParse(input);
  if (!v.success) return { ok: false, error: formatText(messageFor("not_found"), labels) };
  const r = await rpc("delete_shift_time", { p_client_event_id: v.data.cid, p_shift_time_id: v.data.id });
  if (!r.ok) return { ok: false, error: formatText(messageFor(r.code), labels) };
  revalidatePath("/shifts");
  return { ok: true };
}
