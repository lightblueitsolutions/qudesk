"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { readPayload, signPayload } from "@/lib/auth/signed";
import { loadShell } from "@/lib/context/shell";
import { formatText, GENERIC_LABELS } from "@/lib/labels/format";
import { messageFor } from "@/lib/server/errors";
import { kickOutbox } from "@/lib/jobs/auth";
import { rpc } from "@/lib/server/rpc";
import { supabaseServer } from "@/lib/supabase/server";

/**
 * Calling and hall actions (03 §6 to §8, 08 phase 5). Each validates with Zod and calls one
 * database function, which checks who may call on the counter, locks the queue, writes the
 * events with before/after rows, and broadcasts.
 */

export type Result<T> = { ok: true; data: T } | { ok: false; error: string; code: string };

async function fail(code: string): Promise<{ ok: false; error: string; code: string }> {
  const shell = await loadShell();
  const labels = shell.kind === "tenant" ? shell.ctx.labels : GENERIC_LABELS;
  return { ok: false, error: formatText(messageFor(code), labels), code };
}
async function call<T>(fn: string, args: Record<string, unknown>, revalidate = true): Promise<Result<T>> {
  const r = await rpc<T>(fn, args);
  if (r.ok && revalidate) revalidatePath("/w", "layout");
  if (r.ok) kickOutbox();
  return r.ok ? { ok: true, data: r.data } : fail(r.code);
}
const uuid = z.uuid();
const ids = (...v: unknown[]) => v.every((x) => uuid.safeParse(x).success);

/** What the button was showing: who is at the counter and, where it matters, who is next (null: nobody). The database refuses the press if that changed. */
export interface Seen { current: string | null; next?: string | null }
const seenOf = (s: Seen | undefined) => {
  const v = z.object({ current: uuid.nullable(), next: uuid.nullable().optional() }).safeParse(s);
  return v.success ? v.data : null;
};

export async function callNextAction(cid: string, counterId: string, seen?: Seen): Promise<Result<{ called: string | null; event_id: string | null }>> {
  if (!ids(cid, counterId)) return fail("invalid_counter");
  return call("call_next", { p_client_event_id: cid, p_counter_id: counterId, p_seen: seenOf(seen) });
}

export async function finishAction(cid: string, counterId: string, seen?: Seen): Promise<Result<{ served: string; event_id: string | null }>> {
  if (!ids(cid, counterId)) return fail("invalid_counter");
  return call("finish_visitor", { p_client_event_id: cid, p_counter_id: counterId, p_seen: seenOf(seen) });
}

export async function callAgainAction(cid: string, counterId: string, seen?: Seen): Promise<Result<{ recall: number; event_id: string | null }>> {
  if (!ids(cid, counterId)) return fail("invalid_counter");
  return call("call_again", { p_client_event_id: cid, p_counter_id: counterId, p_seen: seenOf(seen) });
}

export async function moveBackAction(cid: string, counterId: string, seen?: Seen): Promise<Result<{ missed: boolean; called: string | null; event_id: string | null }>> {
  if (!ids(cid, counterId)) return fail("invalid_counter");
  return call("move_back_and_call_next", { p_client_event_id: cid, p_counter_id: counterId, p_seen: seenOf(seen) });
}

export async function callTokenAction(cid: string, counterId: string, entryId: string, seen?: Seen): Promise<Result<{ called: string; event_id: string | null }>> {
  if (!ids(cid, counterId, entryId)) return fail("not_found");
  return call("call_token", { p_client_event_id: cid, p_counter_id: counterId, p_entry_id: entryId, p_seen: seenOf(seen) });
}

export async function directTokenAction(cid: string, counterId: string, name?: string, seen?: Seen): Promise<Result<{ visit_id: string; token: string; event_id: string | null }>> {
  if (!ids(cid, counterId)) return fail("invalid_counter");
  const n = (name ?? "").trim();
  if (n.length > 80) return fail("invalid_name");
  return call("direct_token", { p_client_event_id: cid, p_counter_id: counterId, p_name: n || null, p_seen: seenOf(seen) });
}

export async function markReturningAction(cid: string, visitId: string, fromCounterId: string, toShiftId?: string): Promise<Result<{ queue_entry_id: string; event_id: string | null }>> {
  if (!ids(cid, visitId, fromCounterId) || (toShiftId && !ids(toShiftId))) return fail("not_found");
  return call("mark_returning", { p_client_event_id: cid, p_visit_id: visitId, p_from_counter_id: fromCounterId, p_to_shift_id: toShiftId ?? null });
}

// ---------------------------------------------------------------- transfers
// The last-visit guard is a pop-up with a fixed 5-second countdown before an override can be
// confirmed (03 §7.5). As with the no-mobile countdown (D-0037), the server holds the start
// time in a signed, user-bound cookie, so the countdown cannot be skipped from the browser.
const GUARD_COOKIE = "qd_guard";
const GUARD_SECONDS = 5;
const secret = () => process.env.SERVER_RPC_SECRET ?? "";
async function userId(): Promise<string | null> {
  const shell = await loadShell();
  return shell.kind === "tenant" ? shell.ctx.user.id : null;
}

export interface GuardRule { rule: "continuation" | "switched_away"; provider_name: string; at: string }
export interface GuardResult { fires: boolean; rules: GuardRule[]; from_provider: string | null; to_provider: string | null; seconds: number }

export async function transferGuardAction(entryId: string, toShiftId: string): Promise<Result<GuardResult>> {
  if (!ids(entryId, toShiftId)) return fail("not_found");
  const r = await call<Omit<GuardResult, "seconds">>("transfer_guard", { p_entry_id: entryId, p_to_shift_id: toShiftId }, false);
  if (!r.ok) return r;
  if (r.data.fires) {
    const uid = await userId();
    if (!uid) return fail("not_signed_in");
    (await cookies()).set(GUARD_COOKIE, await signPayload({ uid, entry: entryId, shift: toShiftId, at: Date.now() }, 10 * 60, secret()), {
      httpOnly: true, secure: true, sameSite: "strict", path: "/", maxAge: 10 * 60,
    });
  }
  return { ok: true, data: { ...r.data, rules: r.data.rules ?? [], seconds: r.data.fires ? GUARD_SECONDS : 0 } };
}

const transferInput = z.object({
  cid: uuid, entryId: uuid, toShiftId: uuid, guardOverride: z.boolean().default(false),
  prompt: z.object({ prompt: z.enum(["wait_gap", "overrun"]), offered: z.unknown(), answer: z.unknown() }).optional(),
});
export async function transferAction(input: z.input<typeof transferInput>): Promise<Result<{ queue_entry_id: string; event_id: string | null }>> {
  const v = transferInput.safeParse(input);
  if (!v.success) return fail("invalid_value");
  const i = v.data;
  if (i.guardOverride) {
    const p = await readPayload<{ uid: string; entry: string; shift: string; at: number }>((await cookies()).get(GUARD_COOKIE)?.value, secret());
    const uid = await userId();
    if (!p || p.uid !== uid || p.entry !== i.entryId || p.shift !== i.toShiftId || Date.now() - p.at < GUARD_SECONDS * 1000) return fail("guard_not_confirmed");
  }
  const r = await call<{ queue_entry_id: string; event_id: string | null }>("transfer", {
    p_client_event_id: i.cid, p_entry_id: i.entryId, p_to_shift_id: i.toShiftId, p: { guard_override: i.guardOverride, prompt: i.prompt ?? null },
  });
  if (r.ok && i.guardOverride) (await cookies()).delete(GUARD_COOKIE);
  return r;
}

// ---------------------------------------------------------------- prompts and messages
const promptInput = z.object({
  cid: uuid, locationId: uuid, prompt: z.enum(["wait_gap", "overrun", "pressure"]),
  offered: z.unknown().optional(), answer: z.enum(["shown", "started", "dismissed"]), counterId: uuid.optional(), hallId: uuid.optional(),
});
export async function answerPromptAction(input: z.input<typeof promptInput>): Promise<Result<{ ok: true }>> {
  const v = promptInput.safeParse(input);
  if (!v.success) return fail("invalid_value");
  const i = v.data;
  return call("answer_prompt", {
    p_client_event_id: i.cid, p_location_id: i.locationId,
    p: { prompt: i.prompt, offered: i.offered ?? null, answer: i.answer, counter_id: i.counterId ?? null, hall_id: i.hallId ?? null },
  }, false);
}

export async function messageOperatorsAction(cid: string, counterId: string, body: string): Promise<Result<{ ok: true }>> {
  if (!ids(cid, counterId)) return fail("invalid_counter");
  const b = body.trim();
  if (b.length < 1 || b.length > 200) return fail("invalid_message");
  return call("message_operators", { p_client_event_id: cid, p_counter_id: counterId, p_body: b });
}

// ---------------------------------------------------------------- live updates
/**
 * The signed-in user's access token for the browser's Realtime connection (06 §3). The
 * channels are private: the database policy admits only topics at the user's own locations.
 */
export async function realtimeTokenAction(): Promise<Result<{ token: string; expiresAt: number }>> {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getSession();
  const s = data.session;
  if (!s) return fail("not_signed_in");
  return { ok: true, data: { token: s.access_token, expiresAt: (s.expires_at ?? 0) * 1000 } };
}
