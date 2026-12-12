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
