"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/admin/actions";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";

/** Switches one-letter shortcuts on or off for the person signed in (v8.1 §9.11, D-0471). Setting it twice changes nothing. */
export async function singleKeysAction(_: ActionState, f: FormData): Promise<ActionState> {
  const r = await rpc("set_my_preferences", { p: { single_keys_on: f.get("on") === "1" } });
  if (!r.ok) return failWith(r.code);
  revalidatePath("/", "layout");
  return { ok: true };
}
