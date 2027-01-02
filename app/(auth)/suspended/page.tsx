import type { Metadata } from "next";
import { BareCard } from "@/components/auth/bare-card";
import { FinishLeaving } from "@/components/offline/finish-leaving";
import { SignOutForm } from "@/components/offline/sign-out-form";
import { SubscriptionView, type Subscription } from "@/components/settings/subscription-section";
import { labelsFrom } from "@/lib/context/shell";
import { rpc } from "@/lib/server/rpc";
import type { DateFormat } from "@/lib/time/clock";

export const metadata: Metadata = { title: "No access" };

interface Suspended { organisation: string; date_format: DateFormat; super_admin: boolean; labels: Record<string, [string, string]>; subscription: Subscription | null }

const SignOut = () => <SignOutForm><button type="submit" className="qd-btn qd-btn--secondary w-full">Sign out</button></SignOutForm>;

/** The account is suspended or deactivated, or its organisation is (template J; v8.1 §2.6, D-0469). The Super Admin also sees the subscription. */
export default async function SuspendedPage() {
  const r = await rpc<Suspended | null>("suspended_context", {});
  const s = r.ok ? r.data : null;
  return (
    <BareCard below={s?.subscription ? <SubscriptionView data={s.subscription} labels={labelsFrom(s.labels)} dateFormat={s.date_format} /> : null}>
      <FinishLeaving />
      <h1 className="font-display text-h1 text-ink">{s ? "Subscription suspended" : "This account cannot be used right now"}</h1>
      <p className="mt-2 text-body text-ink-2">
        {!s ? "Your access is paused. Ask your administrator to restore it."
          : s.super_admin ? `${s.organisation} is paused, for everybody. Nothing is deleted. Ask QuDesk support to make it active again.`
            : `${s.organisation} is paused, for everybody. Nothing is deleted. Your Super Admin can have it made active again.`}
      </p>
      {s?.super_admin && !s.subscription ? <p className="mt-2 text-small text-ink-3">Sign out and in again to see the subscription.</p> : null}
      <div className="mt-4"><SignOut /></div>
    </BareCard>
  );
}
