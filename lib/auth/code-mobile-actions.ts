"use server";

import { revalidatePath } from "next/cache";
import { sendStepUpCode, verifyStepUp } from "@/lib/auth/step-up";

/** My profile: prove that the mobile on the account is yours, so that sign-in codes can go there (D-0444). */
export type CodeMobileState = { sent?: boolean; done?: boolean; error?: string };

export async function sendMobileCodeAction(): Promise<CodeMobileState> {
  const r = await sendStepUpCode("mobile");
  return r.ok ? { sent: true } : { error: r.error };
}

export async function confirmMobileAction(_: CodeMobileState, f: FormData): Promise<CodeMobileState> {
  const r = await verifyStepUp(String(f.get("code") ?? "").trim());
  if (!r.ok) return { error: r.error };
  revalidatePath("/profile");
  return { done: true };
}
