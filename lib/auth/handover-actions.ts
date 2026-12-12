"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { sendStepUpCode, verifyStepUp } from "@/lib/auth/step-up";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";
import { serverRpcSecret } from "@/lib/supabase/server";
import type { ActionState } from "@/lib/admin/actions";

/**
 * Super Admin grant and transfer (v4.1 §5.6, D-0149). Each side confirms with a fresh emailed
 * code; the server secret goes to the database only after the code checks out.
 */
export interface HandoverState extends ActionState { codeSentTo?: string }

const uuid = z.uuid();

export async function sendHandoverCodeAction(): Promise<HandoverState> {
  const r = await sendStepUpCode();
  return r.ok ? { codeSentTo: r.email, at: Date.now() } : { ok: false, error: r.error, at: Date.now() };
}

export async function startHandoverAction(_: HandoverState, f: FormData): Promise<HandoverState> {
  const to = String(f.get("to_user") ?? "");
  const mode = f.get("mode") === "transfer" ? "transfer" : "grant";
  const role = String(f.get("from_role") ?? "");
  if (!uuid.safeParse(to).success) return failWith("invalid_handover_user");
  if (mode === "transfer" && !uuid.safeParse(role).success) return failWith("invalid_role");
  const v = await verifyStepUp(String(f.get("code") ?? "").trim());
  if (!v.ok) return { ok: false, error: v.error, at: Date.now(), codeSentTo: "again" };
  const r = await rpc("start_super_admin_handover", { p_secret: serverRpcSecret(), p_to_user: to, p_mode: mode, p_from_role: mode === "transfer" ? role : null });
  if (!r.ok) return failWith(r.code);
  revalidatePath("/settings/users");
  return { ok: true, at: Date.now() };
}

export async function acceptHandoverAction(_: HandoverState, f: FormData): Promise<HandoverState> {
  const id = String(f.get("id") ?? "");
  if (!uuid.safeParse(id).success) return failWith("handover_expired");
  const v = await verifyStepUp(String(f.get("code") ?? "").trim());
  if (!v.ok) return { ok: false, error: v.error, at: Date.now(), codeSentTo: "again" };
  const r = await rpc("accept_super_admin_handover", { p_secret: serverRpcSecret(), p_id: id });
  if (!r.ok) return failWith(r.code);
  revalidatePath("/", "layout");
  redirect("/");
}

export async function cancelHandoverAction(_: HandoverState, f: FormData): Promise<HandoverState> {
  const id = String(f.get("id") ?? "");
  if (!uuid.safeParse(id).success) return failWith("not_found");
  const r = await rpc("cancel_super_admin_handover", { p_id: id });
  if (!r.ok) return failWith(r.code);
  revalidatePath("/", "layout");
  redirect("/");
}
