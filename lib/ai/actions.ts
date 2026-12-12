"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/lib/admin/actions";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";

/**
 * AI connector switches and disconnects (LBIT v6.1 §22.4 to §22.6). The database checks who
 * may do what, ends the AI app's consent and sessions, and audits every change.
 */

const cidOf = (f: FormData) => {
  const v = z.uuid().safeParse(f.get("cid"));
  return v.success ? v.data : randomUUID();
};
const on = (f: FormData) => f.get("on") === "on" || f.get("on") === "true";

function done(): ActionState {
  revalidatePath("/settings/ai-assistant");
  revalidatePath("/profile/ai-assistant");
  revalidatePath("/settings/roles");
  return { ok: true, at: Date.now() };
}

/** §22.4: AI assistant access On or Off for the whole organisation. Off ends every connection. */
export async function setAiAssistantAccessAction(_: ActionState, f: FormData): Promise<ActionState> {
  const r = await rpc("set_ai_assistant_access", { p_client_event_id: cidOf(f), p_on: on(f) });
  return r.ok ? done() : failWith(r.code);
}

/** §22.5: may users of this role connect an AI assistant. No ends that role's connections. */
export async function setRoleAiAssistantAction(_: ActionState, f: FormData): Promise<ActionState> {
  const role = z.uuid().safeParse(f.get("role_id"));
  if (!role.success) return failWith("not_found");
  const r = await rpc("set_role_ai_assistant", { p_client_event_id: cidOf(f), p_role_id: role.data, p_on: on(f) });
  return r.ok ? done() : failWith(r.code);
}

/** §22.6: My AI access. Off disconnects every AI the user connected and refuses new ones. */
export async function setMyAiAccessAction(_: ActionState, f: FormData): Promise<ActionState> {
  const r = await rpc("set_my_ai_access", { p_client_event_id: cidOf(f), p_on: on(f) });
  return r.ok ? done() : failWith(r.code);
}

/** Disconnect one connection (`id`), all of one's own (`scope=mine`) or all in the organisation (`scope=all`). */
export async function disconnectAiAction(_: ActionState, f: FormData): Promise<ActionState> {
  const id = z.uuid().safeParse(f.get("id"));
  const scope = f.get("scope") === "all" ? "all" : f.get("scope") === "mine" ? "mine" : null;
  if (!id.success && !scope) return failWith("not_found");
  const r = await rpc("ai_disconnect", { p_client_event_id: cidOf(f), p_id: id.success ? id.data : null, p_scope: id.success ? null : scope });
  return r.ok ? done() : failWith(r.code);
}
