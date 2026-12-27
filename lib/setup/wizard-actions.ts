"use server";

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";
import type { ActionState } from "@/lib/admin/actions";

/** Finishes the first-login setup (v4.1 §2.5, D-0148); the database checks nothing is missing. */
export async function completeSetupAction(_: ActionState, f: FormData): Promise<ActionState> {
  const cid = String(f.get("cid") ?? "");
  const r = await rpc("complete_setup", { p_client_event_id: /^[0-9a-f-]{36}$/i.test(cid) ? cid : randomUUID() });
  if (!r.ok) return failWith(r.code);
  revalidatePath("/", "layout");
  redirect("/");
}

/** Switches the set-up steps off ("Don't show setup again") or on (v8.1 §2.5, D-0468). Super Admin only, checked in the database. */
export async function setupStepsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const cid = String(f.get("cid") ?? "");
  const on = f.get("on") === "1";
  const r = await rpc("set_setup_steps", { p_client_event_id: /^[0-9a-f-]{36}$/i.test(cid) ? cid : randomUUID(), p_on: on });
  if (!r.ok) return failWith(r.code);
  revalidatePath("/", "layout");
  redirect(on ? "/setup" : "/");
}
