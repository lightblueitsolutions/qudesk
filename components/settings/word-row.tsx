"use client";

import { useActionState, useState } from "react";
import { resetLabelAction, saveLabelAction, type ActionState } from "@/lib/admin/actions";
import { Badge } from "@/components/ui/panel";

/** One row of the Words table (ux-spec §10.15): saves on Enter or blur, with a reset. */
export function WordRow({ k, generic, current, source, locationId }: {
  k: string;
  generic: { singular: string; plural: string };
  current: { singular: string; plural: string };
  source: "Pack" | "Override" | "Inherited";
  locationId: string | null;
}) {
  const [state, save, saving] = useActionState(saveLabelAction, {} as ActionState);
  const [resetState, reset] = useActionState(resetLabelAction, {} as ActionState);
  const [cid, setCid] = useState(() => crypto.randomUUID());
  const [values, setValues] = useState(current);
  const dirty = values.singular !== current.singular || values.plural !== current.plural;

  return (
    <tr>
      <td>
        <span className="block font-semibold text-ink">{generic.singular} / {generic.plural}</span>
        <span className="block font-mono text-caption text-ink-3">{k}</span>
      </td>
      <td className="max-tablet:col-span-full">
        <form
          action={(f) => { save(f); setCid(crypto.randomUUID()); }}
          className="flex items-center gap-2"
          onBlur={(e) => { if (dirty && !e.currentTarget.contains(e.relatedTarget as Node)) e.currentTarget.requestSubmit(); }}
        >
          <input type="hidden" name="cid" value={cid} />
          <input type="hidden" name="key" value={k} />
          {locationId ? <input type="hidden" name="location_id" value={locationId} /> : null}
          <input name="singular" value={values.singular} onChange={(e) => setValues({ ...values, singular: e.target.value })} maxLength={40} className="qd-input min-w-0 flex-1 tablet:min-w-24" aria-label={`${k} singular`} />
          <input name="plural" value={values.plural} onChange={(e) => setValues({ ...values, plural: e.target.value })} maxLength={40} className="qd-input min-w-0 flex-1 tablet:min-w-24" aria-label={`${k} plural`} />
          <button type="submit" hidden disabled={saving} />
        </form>
        {state.error ? <p className="text-caption text-bad">{state.error}</p> : null}
      </td>
      <td>
        <Badge tone={source === "Pack" ? "neutral" : "info"}>{source}</Badge>
      </td>
      <td className="text-right whitespace-nowrap">
        {source === "Override" ? (
          <form action={(f) => { reset(f); setValues(generic); }}>
            <input type="hidden" name="cid" value={cid} />
            <input type="hidden" name="key" value={k} />
            {locationId ? <input type="hidden" name="location_id" value={locationId} /> : null}
            <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm">Reset to pack</button>
            {resetState.error ? <span className="text-caption text-bad">{resetState.error}</span> : null}
          </form>
        ) : null}
      </td>
    </tr>
  );
}
