"use client";

import { useActionState, useState } from "react";
import { resetLabelAction, saveLabelAction, type ActionState } from "@/app/actions/admin";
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
      <td className="h-11 border-b border-line px-3 font-mono text-caption text-ink-3">{k}</td>
      <td className="h-11 border-b border-line px-3 text-ink-2">{generic.singular} / {generic.plural}</td>
      <td className="h-11 border-b border-line px-3">
        <form
          action={(f) => { save(f); setCid(crypto.randomUUID()); }}
          className="flex items-center gap-2"
          onBlur={(e) => { if (dirty && !e.currentTarget.contains(e.relatedTarget as Node)) e.currentTarget.requestSubmit(); }}
        >
          <input type="hidden" name="cid" value={cid} />
          <input type="hidden" name="key" value={k} />
          {locationId ? <input type="hidden" name="location_id" value={locationId} /> : null}
          <input name="singular" value={values.singular} onChange={(e) => setValues({ ...values, singular: e.target.value })} maxLength={40} className="qd-input h-8" aria-label={`${k} singular`} />
          <input name="plural" value={values.plural} onChange={(e) => setValues({ ...values, plural: e.target.value })} maxLength={40} className="qd-input h-8" aria-label={`${k} plural`} />
          <button type="submit" hidden disabled={saving} />
        </form>
        {state.error ? <p className="text-caption text-bad">{state.error}</p> : null}
      </td>
      <td className="h-11 border-b border-line px-3">
        <Badge tone={source === "Pack" ? "neutral" : "info"}>{source}</Badge>
      </td>
      <td className="h-11 border-b border-line px-3 text-right">
        {source === "Override" ? (
          <form action={(f) => { reset(f); setValues(generic); }}>
            <input type="hidden" name="cid" value={cid} />
            <input type="hidden" name="key" value={k} />
            {locationId ? <input type="hidden" name="location_id" value={locationId} /> : null}
            <button type="submit" className="qd-btn qd-btn--ghost qd-btn--sm">Reset to pack</button>
            {resetState.error ? <span className="text-caption text-bad">{resetState.error}</span> : null}
          </form>
        ) : null}
      </td>
    </tr>
  );
}
