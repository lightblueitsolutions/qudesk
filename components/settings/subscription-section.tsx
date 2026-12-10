import type { ShellContext } from "@/lib/context/types";
import { rpc } from "@/lib/server/rpc";
import { Badge } from "@/components/ui/panel";
import { createT } from "@/lib/labels/format";
import { SettingsCard, SettingsPage } from "./layout";

interface Subscription {
  organisation_status: string;
  plan: null | {
    name: string; status: string; started_at: string; ends_at: string | null;
    price_per_location_month: number; currency: string;
    included_users: number; included_counters: number; included_displays: number;
  };
  usage: { locations: number; users: number; counters: number; displays: number };
}

/**
 * Settings, Subscription (LBIT v4.1 §8, D-0146): the plan and what the organisation uses
 * against it. Read only; QuDesk takes no payments in the product, so plan changes go
 * through platform support.
 */
export async function SubscriptionSection({ ctx }: { ctx: ShellContext }) {
  const t = createT(ctx.labels);
  const r = await rpc<Subscription>("my_subscription", {});
  const day = (iso: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: ctx.clock.timeZone }).format(new Date(iso));
  if (!r.ok) {
    return <SettingsPage title="Plan and usage" description=""><SettingsCard><p className="text-table text-bad">The plan could not be read.</p></SettingsCard></SettingsPage>;
  }
  const { plan, usage } = r.data;
  const money = (n: number, c: string) => new Intl.NumberFormat("en-IN", { style: "currency", currency: c, maximumFractionDigits: 0 }).format(n);
  const rows: { label: string; used: number; included?: number }[] = [
    { label: t("{Location_plural}"), used: usage.locations },
    { label: t("{User_plural}"), used: usage.users, included: plan ? plan.included_users * Math.max(usage.locations, 1) : undefined },
    { label: t("{Counter_plural}"), used: usage.counters, included: plan ? plan.included_counters * Math.max(usage.locations, 1) : undefined },
    { label: t("{Counter_type.display_plural}"), used: usage.displays, included: plan ? plan.included_displays * Math.max(usage.locations, 1) : undefined },
  ];
  return (
    <SettingsPage title="Plan and usage" description={t("Your {organisation}'s plan and what it uses today. To change the plan, ask platform support.")}>
      <SettingsCard title="Plan">
        {plan ? (
          <dl className="grid grid-cols-1 gap-4 text-table tablet:grid-cols-3" data-testid="subscription-plan">
            <div><dt className="text-caption text-ink-3">Plan</dt><dd className="flex items-center gap-2">{plan.name}<Badge tone={plan.status === "active" ? "ok" : "warn"}>{plan.status[0]!.toUpperCase() + plan.status.slice(1)}</Badge></dd></div>
            <div><dt className="text-caption text-ink-3">{t("Price per {location} a month")}</dt><dd className="figures">{money(Number(plan.price_per_location_month), plan.currency)}</dd></div>
            <div><dt className="text-caption text-ink-3">Since</dt><dd className="figures">{day(plan.started_at)}{plan.ends_at ? ` · ends ${day(plan.ends_at)}` : ""}</dd></div>
          </dl>
        ) : <p className="text-table text-ink-3">No plan is attached yet. Platform support sets it up.</p>}
      </SettingsCard>
      <SettingsCard title="Usage" description={plan ? t("Included amounts are per {location}, multiplied by your {location_plural}.") : undefined}>
        <dl className="grid grid-cols-2 gap-4 text-table tablet:grid-cols-4" data-testid="subscription-usage">
          {rows.map((x) => (
            <div key={x.label}>
              <dt className="text-caption text-ink-3">{x.label}</dt>
              <dd className="figures text-title">{x.used}{x.included !== undefined ? <span className="text-table text-ink-3"> of {x.included}</span> : null}</dd>
            </div>
          ))}
        </dl>
      </SettingsCard>
    </SettingsPage>
  );
}
