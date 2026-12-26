import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BareCard } from "@/components/auth/bare-card";
import { SecondStepForm } from "@/components/auth/second-step-form";
import { signOutAction } from "@/lib/auth/actions";
import { secondStepOffer } from "@/lib/auth/second-step-actions";
import { loadShell } from "@/lib/context/shell";

export const metadata: Metadata = { title: "Two-factor sign-in" };

/** Everything waits behind this page while two-factor applies and this sign-in has no second step yet (D-0287). */
export default async function TwoFactorPage() {
  const shell = await loadShell();
  if (shell.kind !== "second_step") redirect("/");
  const offer = await secondStepOffer();
  if (!offer) redirect("/sign-in");
  return (
    <BareCard showProduct>
      <div className="flex flex-col gap-4">
        <h1 className="font-display text-h1 text-ink">{offer.setUp ? "Confirm it is you" : "Set up two-factor sign-in"}</h1>
        <p className="text-table text-ink-2">Your organisation requires a second step after your password. You stay signed in and carry on where you were.</p>
        <SecondStepForm offer={offer} />
        <form action={signOutAction}>
          <button type="submit" className="qd-btn qd-btn--ghost qd-btn--sm">Sign out</button>
        </form>
      </div>
    </BareCard>
  );
}
