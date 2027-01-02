"use client";

import { useActionState, useState } from "react";
import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ActionState } from "@/lib/admin/actions";
import { chooseCounterAction } from "@/lib/setup/actions";
import { FormStatus } from "@/components/ui/form-status";

/** "Where are you working today?" (ux-spec §5.2): one 48 px row per counter, last choice pre-selected. */
export function CounterPicker({ locationId, counters, preselected, submitLabel }: {
  locationId: string; counters: { id: string; name: string; typeLabel: string }[]; preselected: string | null; submitLabel: string;
}) {
  const router = useRouter();
  const [choice, setChoice] = useState(preselected ?? counters[0]?.id ?? "");
  const [state, action, pending] = useActionState(async (s: ActionState, f: FormData) => {
    const r = await chooseCounterAction(s, f);
    if (r.ok) router.push(`/w/${String(f.get("counter_id"))}`);
    return r;
  }, {} as ActionState);
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="location_id" value={locationId} />
      {counters.map((c) => (
        <label key={c.id} className="qd-choice">
          <input type="radio" name="counter_id" value={c.id} checked={choice === c.id} onChange={() => setChoice(c.id)} className="sr-only" />
          <span><b>{c.name}</b><small>{c.typeLabel}</small></span>
          {choice === c.id ? <Check aria-hidden /> : null}
        </label>
      ))}
      <button type="submit" className="qd-btn qd-btn--primary qd-btn--lg mt-2 w-full" disabled={pending || !choice}>{submitLabel}</button>
      <FormStatus state={state} />
    </form>
  );
}
