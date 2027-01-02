"use client";

import "@/app/styles/receipt.css";
import { useActionState, useRef, useState } from "react";
import { Receipt } from "@/components/print/receipt";
import { Field } from "@/components/ui/field";
import type { ActionState } from "@/lib/admin/actions";
import { createT, type Labels } from "@/lib/labels/format";
import { FOOT_LINES, HEAD_LINES, LINE_MAX, letterheadFrom, type HeadSwitch, type Letterhead } from "@/lib/print/letterhead";
import { saveLetterheadAction } from "@/lib/print/letterhead-actions";
import { DEFAULTS, type HeadData } from "@/lib/print/token-fields";
import { keepTyped, orLineLost } from "@/lib/ui/submit";
import { SaveBar, useDirty } from "./save-bar";

const POSITIONS = [["left", "Left"], ["centre", "Centre"], ["right", "Right"]] as const;

interface Props { labels: Labels; locationId: string | null; /** The {location} keeps parts of its own. */ own: boolean; value: Letterhead; head: HeadData; canEdit: boolean; sample: { provider: string; counter: string } }

/** One letterhead with an example {token} beside it (v8.1 §8.14, D-0463). Without a {location} it is the organisation's own. */
export function LetterheadForm(props: Props) {
  // Its own parts taken away: the form starts again from the organisation's. After a save it stays, with its "Saved".
  const [own, setOwn] = useState(props.own);
  const [round, setRound] = useState(0);
  if (own !== props.own) { setOwn(props.own); if (own) setRound(round + 1); }
  return <Fields key={round} {...props} />;
}

function Fields({ labels, locationId, value, head, canEdit, sample }: Props) {
  const t = createT(labels);
  const [state, action, pending] = useActionState(orLineLost(saveLetterheadAction), {} as ActionState);
  const [cid, setCid] = useState(() => crypto.randomUUID());
  const [live, setLive] = useState(value);
  const ref = useRef<HTMLFormElement>(null);
  const { dirty, discard } = useDirty(ref, state);
  const read = () => { if (ref.current) setLive(letterheadFrom(new FormData(ref.current))); };
  // Each part, and whether it is filled in for the example's {location}.
  const parts: [HeadSwitch, string, unknown][] = [
    ["head_location_logo", t("{Location} logo"), head.location_logo],
    ["head_organisation_logo", t("{Organisation} logo"), head.organisation_logo],
    ["head_organisation", t("{Organisation} name"), head.organisation_name],
    ["head_location_name", t("{Location} name (English)"), head.location_name],
    ["head_local_name", t("{Location} name (local language)"), head.local_name],
    ["head_address_line1", "Address line 1", head.address_line1],
    ["head_address_line2", "Address line 2", head.address_line2],
    ["head_address_line3", "Address line 3", head.address_line3],
    ["head_city", "City", head.city],
    ["head_region", "State or region", head.region],
    ["head_postal_code", "Postal code", head.postal_code],
    ["head_country", "Country", head.country],
    ["head_phone", "Phone number", head.phone],
    ["head_email", "Email", head.email],
  ];
  const group = "flex flex-col gap-3 rounded-panel border border-line bg-surface shadow-card p-4";
  return (
    <div className="qd-form">
    <form id="letterhead-form" ref={ref} onSubmit={keepTyped((f) => { action(f); setCid(crypto.randomUUID()); })} onChange={read} onInput={read} className="grid grid-cols-1 items-start gap-4 desktop:grid-cols-[minmax(0,1fr)_auto]">
      <input type="hidden" name="cid" value={cid} />
      <input type="hidden" name="location_id" value={locationId ?? ""} />
      <input type="hidden" name="was" value={JSON.stringify(value)} />
      <div className="flex min-w-0 flex-col gap-4">
        <fieldset className={group} disabled={!canEdit}>
          <legend className="qd-group-title">Top</legend>
          <p className="text-caption text-ink-3">{t("Printed as it stands in the {location} and {organisation} settings, always the newest. Greyed parts are not filled in there yet.")}</p>
          <div className="grid grid-cols-1 gap-x-4 gap-y-2 tablet:grid-cols-2">
            {parts.map(([name, label, there]) => (
              <label key={name} className={`flex items-center gap-2 text-table ${there ? "text-ink" : "text-ink-3"}`}>
                <input type="checkbox" name={name} defaultChecked={value[name]} className="qd-check" />{label}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2" role="radiogroup" aria-label="Logo position">
            <span className="qd-label">Logo position</span>
            {POSITIONS.map(([id, label]) => <label key={id} className="flex items-center gap-2 text-table"><input type="radio" name="logo_position" value={id} defaultChecked={value.logo_position === id} className="qd-check" />{label}</label>)}
          </div>
          <Field label="Your own lines at the top (optional)" help={`Up to ${HEAD_LINES} lines, such as a registration or tax number.`}>
            <textarea name="head_lines" defaultValue={value.head_lines.join("\n")} rows={2} maxLength={HEAD_LINES * (LINE_MAX + 2)} className="qd-input h-auto py-2" />
          </Field>
        </fieldset>
        <fieldset className={group} disabled={!canEdit}>
          <legend className="qd-group-title">Bottom</legend>
          <Field label="Your own lines at the bottom (optional)" help={`Up to ${FOOT_LINES} lines, such as terms or a word of thanks.`}>
            <textarea name="foot_lines" defaultValue={value.foot_lines.join("\n")} rows={2} maxLength={FOOT_LINES * (LINE_MAX + 2)} className="qd-input h-auto py-2" />
          </Field>
          <label className="flex items-center gap-2 text-table"><input type="checkbox" name="foot_support" defaultChecked={value.foot_support} className="qd-check" />{t("Support name and numbers of the {organisation}")}</label>
        </fieldset>
        <fieldset className={group} disabled={!canEdit}>
          <legend className="qd-group-title">Paper</legend>
          <label className="flex items-center gap-2 text-table"><input type="checkbox" name="preprinted" defaultChecked={value.preprinted} className="qd-check" />The paper already carries our letterhead</label>
          <p className="text-caption text-ink-3">The top and the bottom then stay blank, and keep their place. Everything prints on 80 mm paper.</p>
        </fieldset>
      </div>
      <aside className="flex flex-col items-center gap-3 rounded-panel bg-sunken p-5 desktop:sticky desktop:top-0" aria-label="Preview">
        <p className="text-small font-medium text-ink-3">Preview, 80 mm</p>
        <div className="qd-receipt rounded-sm px-[4mm] py-[4mm] shadow-md ring-1 ring-line" data-testid="letterhead-preview">
          <Receipt head={head} fields={{ ...DEFAULTS, ...live }}>
            <div className="label">{t("{Token}")}</div>
            <div className="num">012</div>
            <div className="who">{sample.provider}</div>
            <div className="dest">{sample.counter}</div>
          </Receipt>
        </div>
        <p className="max-w-[72mm] text-center text-caption text-ink-3">{t("Example {token} of {name}.", { name: head.location_name })}</p>
      </aside>
    </form>
    {canEdit ? <SaveBar form="letterhead-form" dirty={dirty} pending={pending} state={state} onDiscard={discard} /> : null}
    </div>
  );
}
