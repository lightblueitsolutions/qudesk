"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { wrongCurrentPassword } from "@/lib/auth/current-password";
import { sendStepUpCode, verifyStepUp } from "@/lib/auth/step-up";
import { supabaseServer } from "@/lib/supabase/server";

/** My profile: prove that the mobile on the account is yours, so that sign-in codes can go there (D-0444). */
export type CodeMobileState = { sent?: boolean; done?: boolean; error?: string };

/** Asks for the password first: else an open screen would be enough to make a way in for good. */
export async function sendMobileCodeAction(password: string): Promise<CodeMobileState> {
  const { data } = await (await supabaseServer()).auth.getUser();
  const current = z.string().min(1).max(128).safeParse(password);
  if (!current.success || !data.user?.email) return { error: "Type your current password first." };
  const wrong = await wrongCurrentPassword(data.user.email, current.data);
  if (wrong) return { error: wrong };
  const r = await sendStepUpCode("mobile");
  return r.ok ? { sent: true } : { error: r.error };
}

export async function confirmMobileAction(_: CodeMobileState, f: FormData): Promise<CodeMobileState> {
  const r = await verifyStepUp(String(f.get("code") ?? "").trim(), "mobile");
  if (!r.ok) return { error: r.error };
  revalidatePath("/profile");
  return { done: true };
}
