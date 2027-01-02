import type { ShellContext } from "@/lib/context/types";
import { rpc } from "@/lib/server/rpc";
import { Badge, Table, Td } from "@/components/ui/panel";
import { createT, type Labels } from "@/lib/labels/format";
import { SettingsCard, SettingsPage } from "./layout";
import { formatPlainDate, type DateFormat } from "@/lib/time/clock";

export interface Subscription {
  organisation_status: string;
  plan: null | {
    name: string; status: string; term_start: string; term_end: string | null; renewed_to: string | null;
    price_per_location_month: number; currency: string;
    included_users: number; included_counters: number; included_displays: number;
  };
  since: string | null;
  payments: { paid_on: string; amount: number; currency: string; plan: string; reference: string }[];
  usage: { locations: number; users: number; counters: number; displays: number };
}

/**
 * Settings, Subscription (v8.1 §24.7, D-0146, D-0369): the plan, its term, the payments the
 * organisation made and what it uses. Read only: QuDesk takes no payments in the product, so
 * terms and payments are written in the Product Admin Console.
 */
export async function SubscriptionSection({ ctx }: { ctx: ShellContext }) {
  const r = await rpc<Subscription>("my_subscription", {});
  if (!r.ok) {
    return <SettingsPage title="Plan and usage" description=""><SettingsCard><p className="text-table text-bad">The plan could not be read.</p></SettingsCard></SettingsPage>;
  }
  return <SubscriptionView data={r.data} labels={ctx.labels} dateFormat={ctx.clock.dateFormat} />;
}

/** The page itself; a suspended organisation's Super Admin sees it on /suspended (v8.1 §2.6, D-0469). */
export function SubscriptionView({ data, labels, dateFormat }: { data: Subscription; labels: Labels; dateFormat: DateFormat }) {
  const t = createT(labels);
  const day = (d: string) => formatPlainDate(d, dateFormat);
  const { plan, usage, payments, since } = data;
  const money = (n: number, c: string) => new Intl.NumberFormat("en-IN", { style: "currency", currency: c, minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }).format(n);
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
            <div><dt className="text-caption text-ink-3">{t("Price per {location} a month, without GST")}</dt><dd className="figures">{money(Number(plan.price_per_location_month), plan.currency)}</dd></div>
            <div><dt className="text-caption text-ink-3">Term</dt><dd className="figures">{day(plan.term_start)}{plan.term_end ? ` to ${day(plan.term_end)}` : ", no end date"}{plan.renewed_to ? `. Next term to ${day(plan.renewed_to)}` : ""}</dd></div>
            {since ? <div><dt className="text-caption text-ink-3">Subscriber since</dt><dd className="figures">{day(since)}</dd></div> : null}
          </dl>
        ) : <p className="text-table text-ink-3">No plan is attached yet. Platform support sets it up.</p>}
      </SettingsCard>
      <SettingsCard title="Payments received" flush={payments.length > 0}>
        {payments.length ? (
          <Table head={["Date", "Amount", "Plan", "Payment reference"]}>
            {payments.map((x) => (
              <tr key={`${x.paid_on} ${x.reference}`}><Td nowrap className="figures">{day(x.paid_on)}</Td><Td nowrap className="figures">{money(Number(x.amount), x.currency)}</Td><Td>{x.plan}</Td><Td mono>{x.reference}</Td></tr>
            ))}
          </Table>
        ) : <p className="text-table text-ink-3">None recorded yet.</p>}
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
