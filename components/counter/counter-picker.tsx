"use client";

import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import type { ActionState } from "@/app/actions/admin";
import { chooseCounterAction } from "@/app/actions/setup";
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
    <form action={action} className="mt-4 flex flex-col gap-2">
      <input type="hidden" name="location_id" value={locationId} />
      {counters.map((c) => (
        <label key={c.id} className={`flex h-12 cursor-pointer items-center gap-3 rounded-control border px-3 ${choice === c.id ? "border-brand bg-brand-subtle" : "border-line hover:bg-hover"}`}>
          <input type="radio" name="counter_id" value={c.id} checked={choice === c.id} onChange={() => setChoice(c.id)} className="qd-check" />
          <span className="flex flex-col">
            <span className="text-table font-semibold text-ink">{c.name}</span>
            <span className="text-caption text-ink-3">{c.typeLabel}</span>
          </span>
        </label>
      ))}
      <button type="submit" className="qd-btn qd-btn--primary mt-2 w-full" disabled={pending || !choice}>{submitLabel}</button>
      <FormStatus state={state} />
    </form>
  );
}
