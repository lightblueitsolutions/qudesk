"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/app/actions/admin";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";

/**
 * Signed-in devices (v6.1 §5.5). The database checks who may sign out what, ends the
 * Supabase session, and audits every forced sign-out.
 */

const Ids = z.array(z.string().uuid()).max(500);

function idsOf(form: FormData): string[] | null {
  const parsed = Ids.safeParse(form.getAll("session_id").map(String));
  return parsed.success ? parsed.data : null;
}

/** Super Admin: the ticked sessions, or every device of one user (`all_for`). */
export async function signOutSessionsAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const allFor = z.string().uuid().safeParse(form.get("all_for"));
  const ids = idsOf(form);
  if (!allFor.success && (!ids || ids.length === 0)) return failWith("no_sessions_ticked");
  const r = await rpc<{ signed_out: number }>("sign_out_sessions", {
    p_client_event_id: String(form.get("cid") || randomUUID()),
    p_ids: allFor.success ? null : ids,
    p_user: allFor.success ? allFor.data : null,
  });
  if (!r.ok) return failWith(r.code);
  revalidatePath("/settings", "layout");
  return { ok: true, at: Date.now(), id: String(r.data.signed_out) };
}

/** Own: the ticked own sessions, or every other device when none is ticked. */
export async function signOutMySessionsAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const ids = idsOf(form);
  if (!ids) return failWith("no_sessions_ticked");
  const r = await rpc<{ signed_out: number }>("sign_out_my_sessions", {
    p_client_event_id: String(form.get("cid") || randomUUID()),
    p_ids: ids.length ? ids : null,
  });
  if (!r.ok) return failWith(r.code);
  revalidatePath("/profile");
  return { ok: true, at: Date.now(), id: String(r.data.signed_out) };
}
