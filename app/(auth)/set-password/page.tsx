import type { Metadata } from "next";
import { BareCard } from "@/components/auth/bare-card";
import { SetPasswordForm } from "@/components/auth/set-password-form";
import { signOutAction } from "@/lib/auth/actions";
import { rpc } from "@/lib/server/rpc";
import { hasSupabase } from "@/lib/supabase/env";

export const metadata: Metadata = { title: "Set your password" };

/** The database says what comes first: the current password, nothing, or a new sign-in (D-0282). */
export default async function SetPasswordPage() {
  const needs = hasSupabase() ? await rpc<string>("password_change_needs") : null;
  if (needs && (!needs.ok || needs.data === "sign_in")) {
    return (
      <BareCard>
        <form action={signOutAction} className="flex flex-col gap-4">
          <h1 className="font-display text-h1 text-ink">Sign in again first</h1>
          <p className="text-table text-ink-2">You need to choose a new password. Sign in once more to show it is you, then choose it.</p>
          <button type="submit" className="qd-btn qd-btn--primary qd-btn--lg w-full">Sign in again</button>
        </form>
      </BareCard>
    );
  }
  return (
    <BareCard>
      <SetPasswordForm askCurrent={needs?.data === "current"} />
      {needs?.data === "current" ? (
        <form action={signOutAction} className="mt-3"><button type="submit" className="qd-btn qd-btn--ghost w-full">Sign out</button></form>
      ) : null}
    </BareCard>
  );
}
