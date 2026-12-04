import { OnboardForm } from "@/components/platform/onboard-form";
import { PlatformFrame } from "@/components/platform/frame";
import { listPlans } from "@/lib/server/platform-queries";

export const metadata = { title: "Onboarding · QuDesk" };

export default async function OnboardingPage() {
  const plans = (await listPlans()).filter((p) => p.active);
  return (
    <PlatformFrame title="Onboarding">
      {plans.length ? <OnboardForm plans={plans.map((p) => ({ id: p.id, name: p.name }))} /> : <p className="text-body text-ink-2">Create an active plan first, under Plans.</p>}
    </PlatformFrame>
  );
}
