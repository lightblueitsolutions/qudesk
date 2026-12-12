import type { Metadata } from "next";
import { signOutAction } from "@/lib/auth/actions";
import { BareCard } from "@/components/auth/bare-card";

export const metadata: Metadata = { title: "No access" };

/** Shown when the account or its organisation is suspended or deactivated (template J). */
export default function SuspendedPage() {
  return (
    <BareCard>
      <h1 className="font-display text-h1 text-ink">This account cannot be used right now</h1>
      <p className="mt-2 text-body text-ink-2">Your access is paused. Ask your administrator to restore it.</p>
      <form action={signOutAction} className="mt-4">
        <button type="submit" className="qd-btn qd-btn--secondary w-full">Sign out</button>
      </form>
    </BareCard>
  );
}
