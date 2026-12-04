"use client";

import { useActionState, useState } from "react";
import { savePlanAction } from "@/app/actions/platform";
import type { ActionState } from "@/app/actions/admin";
import { TextInput } from "@/components/ui/field";
import { FormStatus } from "@/components/ui/form-status";
import type { PlanRow } from "@/lib/server/platform-queries";
import { createT, GENERIC_LABELS } from "@/lib/labels/format";

/** The platform console speaks in generic words; tenants rename theirs in Settings. */
const t = createT(GENERIC_LABELS);

/** One plan as an editable table row; with no plan given, it is the "add" row. */
export function PlanForm({ plan }: { plan?: PlanRow }) {
  const [cid, setCid] = useState(() => crypto.randomUUID());
  const [state, action, pending] = useActionState(async (s: ActionState, f: FormData) => {
    const r = await savePlanAction(s, f);
    setCid(crypto.randomUUID());
    return r;
  }, {} as ActionState);
  return (
    <form action={action} className="grid grid-cols-2 items-end gap-2 border-b border-line p-3 tablet:grid-cols-[1.4fr_1fr_0.6fr_0.8fr_0.8fr_0.8fr_0.7fr_auto]">
      <input type="hidden" name="cid" value={cid} />
      {plan ? <input type="hidden" name="id" value={plan.id} /> : null}
      <TextInput name="name" defaultValue={plan?.name} required maxLength={60} placeholder="Plan name" aria-label="Plan name" />
      <TextInput name="price_per_location_month" type="number" step="0.01" min={0} defaultValue={plan?.price_per_location_month ?? 0} aria-label="Price per branch per month" className="figures" />
      <TextInput name="currency" defaultValue={plan?.currency ?? "INR"} pattern="[A-Z]{3}" maxLength={3} aria-label="Currency" className="figures" />
      <TextInput name="included_users" type="number" min={0} defaultValue={plan?.included_users ?? 10} aria-label="Included staff per branch" className="figures" />
      <TextInput name="included_counters" type="number" min={0} defaultValue={plan?.included_counters ?? 10} aria-label={t("Included {counter_plural} per branch")} className="figures" />
      <TextInput name="included_displays" type="number" min={0} defaultValue={plan?.included_displays ?? 2} aria-label="Included screens per branch" className="figures" />
      <select name="active" defaultValue={plan?.active === false ? "false" : "true"} className="qd-select" aria-label="Status">
        <option value="true">Active</option>
        <option value="false">Retired</option>
      </select>
      <div className="flex items-center gap-2">
        <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={pending}>{plan ? "Save" : "Add"}</button>
        <FormStatus state={state} />
      </div>
    </form>
  );
}
