import { PlanForm } from "@/components/platform/plan-form";
import { PlatformFrame } from "@/components/platform/frame";
import { Panel } from "@/components/ui/panel";
import { listPlans } from "@/lib/server/platform-queries";
import { createT, GENERIC_LABELS } from "@/lib/labels/format";

/** The platform console speaks in generic words; tenants rename theirs in Settings. */
const t = createT(GENERIC_LABELS);

export const metadata = { title: "Plans · QuDesk" };

/** Plans: price per branch per month and the included amounts per branch. Retired plans stay on existing subscriptions. */
export default async function PlansPage() {
  const plans = await listPlans();
  return (
    <PlatformFrame title="Plans">
      <Panel title="Plans" meta={t("Name · price per branch per month · currency · included staff, {counter_plural} and screens per branch · status")} bodyClassName="">
        {plans.map((p) => <PlanForm key={p.id} plan={p} />)}
        <PlanForm />
      </Panel>
    </PlatformFrame>
  );
}
