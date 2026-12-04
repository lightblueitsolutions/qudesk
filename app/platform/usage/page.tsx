import { PlatformFrame } from "@/components/platform/frame";
import { Panel, Table, Td } from "@/components/ui/panel";
import { listPlans, platformOrganisations } from "@/lib/server/platform-queries";

export const metadata = { title: "Usage · QuDesk" };

/** Usage per organisation against its plan. Counts only, no tenant personal data. */
export default async function UsagePage() {
  const [orgs, plans] = await Promise.all([platformOrganisations(), listPlans()]);
  const byName = new Map(plans.map((p) => [p.name, p]));
  return (
    <PlatformFrame title="Usage">
      <Panel title="Billable branches and staff" meta="Price is per branch per month." bodyClassName="">
        <Table head={["Name", "Plan", "Branches", "Active staff", "Included staff", "Monthly"]} empty={orgs.length ? undefined : "Nothing to show yet."}>
          {orgs.map((o) => {
            const plan = o.plan_name ? byName.get(o.plan_name) : undefined;
            const over = plan ? o.active_users > plan.included_users * Math.max(1, o.locations) : false;
            return (
              <tr key={o.id}>
                <Td className="font-semibold">{o.name}</Td>
                <Td>{o.plan_name ?? "—"}</Td>
                <Td mono>{o.locations}</Td>
                <Td mono className={over ? "text-warn" : ""}>{o.active_users}</Td>
                <Td mono>{plan ? plan.included_users * Math.max(1, o.locations) : "—"}</Td>
                <Td mono>{plan ? `${plan.currency} ${(plan.price_per_location_month * o.locations).toFixed(2)}` : "—"}</Td>
              </tr>
            );
          })}
        </Table>
      </Panel>
    </PlatformFrame>
  );
}
