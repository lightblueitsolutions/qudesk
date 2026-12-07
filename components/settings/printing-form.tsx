"use client";

import "@/app/styles/receipt.css";
import { useActionState, useRef, useState } from "react";
import { savePrintingAction, type ActionState } from "@/app/actions/admin";
import { Field, TextInput } from "@/components/ui/field";
import { ReceiptHead } from "@/components/print/receipt-head";
import { createT, type Labels } from "@/lib/labels/format";
import { TEXT_MAX, TOKEN_SWITCHES, type HeadData, type TokenFields, type TokenSwitch } from "@/lib/print/token-fields";
import { SaveBar, useDirty } from "./save-bar";

const newCids = () => [0, 1, 2, 3].map(() => crypto.randomUUID());

interface Live { fields: TokenFields; showsWait: boolean; qrOn: boolean }

function readForm(f: HTMLFormElement, prev: Live): Live {
  const fd = new FormData(f);
  const fields = { ...prev.fields };
  for (const k of TOKEN_SWITCHES) fields[k] = fd.get(k) === "on";
  fields.header = String(fd.get("header") ?? "");
  fields.footer = String(fd.get("footer") ?? "");
  return { fields, showsWait: fd.get("shows_wait") === "on", qrOn: fd.get("qr_enabled") === "on" };
}

/**
 * Settings, {location}, Printing (D-0125, D-0126; revamp D-0130): the tick boxes for the
 * receipt head and the lines of the 80 mm {token}, the tenant's own top and bottom text and
 * the QR code, beside a live preview of the {token} built from this {location}'s details.
 */
export function PrintingForm({ labels, locationId, fields, showsWait, qrEnabled, qrDestination, canEdit, head, sample }: {
  labels: Labels; locationId: string; fields: TokenFields; showsWait: boolean; qrEnabled: boolean; qrDestination: string; canEdit: boolean;
  /** This location's receipt head (names, address, phone, logos) for the preview. */
  head: HeadData;
  /** Example values for the preview's lines. */
  sample: { provider: string; counter: string; hall: string };
}) {
  const [state, action, pending] = useActionState(savePrintingAction, {} as ActionState);
  const [cids, setCids] = useState(newCids);
  const [live, setLive] = useState<Live>({ fields, showsWait, qrOn: qrEnabled });
  const ref = useRef<HTMLFormElement>(null);
  const { dirty, discard } = useDirty(ref, state.at);
  const read = () => { if (ref.current) setLive((p) => readForm(ref.current!, p)); };
  const t = createT(labels);
  const d = !canEdit;
  const headRows: [TokenSwitch, string, boolean][] = [
    ["head_location_logo", t("{Location} logo"), fields.head_location_logo],
    ["head_organisation_logo", t("{Organisation} logo"), fields.head_organisation_logo],
    ["head_organisation", t("{Organisation} name"), fields.head_organisation],
    ["head_location_name", t("{Location} name (English)"), fields.head_location_name],
    ["head_local_name", t("{Location} name (local language)"), fields.head_local_name],
    ["head_address_line1", "Address line 1", fields.head_address_line1],
    ["head_address_line2", "Address line 2", fields.head_address_line2],
    ["head_city", "City", fields.head_city],
    ["head_region", "State or region", fields.head_region],
    ["head_postal_code", "Postal code", fields.head_postal_code],
    ["head_country", "Country", fields.head_country],
    ["head_phone", "Phone number", fields.head_phone],
  ];
  const missing: Partial<Record<TokenSwitch, boolean>> = {
    head_location_logo: !head.location_logo, head_organisation_logo: !head.organisation_logo, head_local_name: !head.local_name,
    head_address_line1: !head.address_line1, head_address_line2: !head.address_line2, head_city: !head.city, head_region: !head.region,
    head_postal_code: !head.postal_code, head_country: !head.country, head_phone: !head.phone,
  };
  const lines: [TokenSwitch | "shows_wait", string, boolean][] = [
    ["provider", t("{Provider} name"), fields.provider],
    ["counter", t("{Counter} name"), fields.counter],
    ["hall", t("{Hall} name"), fields.hall],
    ["booked", t("{Booking} date and time"), fields.booked],
    ["time", "Check-in time", fields.time],
    ["shows_wait", "Approximate waiting time", showsWait],
    ["ahead", t("How many are ahead"), fields.ahead],
  ];
  const f = live.fields;
  const rows: [string, string][] = [];
  if (f.booked) rows.push([t("{Booking}"), "Today · 10:00 am – 1:00 pm"]);
  if (f.time) rows.push(["Checked in", "Today · 10:12 am"]);
  if (live.showsWait) rows.push(["Waiting time", "About 10 to 20 min"]);
  if (f.ahead) rows.push(["Ahead of you", "4"]);

  return (
    <form ref={ref} action={(fd) => { action(fd); setCids(newCids()); }} onChange={read} onInput={read}
      className="grid grid-cols-1 items-start gap-4 desktop:grid-cols-[minmax(0,1fr)_auto]">
      <input type="hidden" name="location_id" value={locationId} />
      {cids.map((c, i) => <input key={i} type="hidden" name={`cid_${i}`} value={c} />)}

      <div className="flex min-w-0 flex-col gap-4">
        <fieldset className="flex flex-col gap-2 rounded-panel border border-line bg-surface p-4" disabled={d}>
          <legend className="px-1 text-caption font-semibold uppercase tracking-wide text-ink-3">Top of the receipt</legend>
          <p className="text-caption text-ink-3">{t("Centred at the top of every {token} and slip at this {location}. Greyed lines have nothing to print yet: fill them in on the Details and Address tabs.")}</p>
          <div className="grid grid-cols-1 gap-x-4 gap-y-2 tablet:grid-cols-2">
            {headRows.map(([name, label, on]) => (
              <label key={name} className={`flex items-center gap-2 text-table ${missing[name] ? "text-ink-4" : "text-ink"}`}>
                <input type="checkbox" name={name} defaultChecked={on} className="qd-check" />{label}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="flex flex-col gap-2 rounded-panel border border-line bg-surface p-4" disabled={d}>
          <legend className="px-1 text-caption font-semibold uppercase tracking-wide text-ink-3">{t("Lines on the {token}")}</legend>
          <p className="text-caption text-ink-3">{t("The {token} number always prints, largest, under the top.")}</p>
          <div className="grid grid-cols-1 gap-x-4 gap-y-2 tablet:grid-cols-2">
            {lines.map(([name, label, on]) => (
              <label key={name} className="flex items-center gap-2 text-table text-ink">
                <input type="checkbox" name={name} defaultChecked={on} className="qd-check" />{label}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="grid grid-cols-1 gap-4 rounded-panel border border-line bg-surface p-4 tablet:grid-cols-2" disabled={d}>
          <legend className="px-1 text-caption font-semibold uppercase tracking-wide text-ink-3">Your text and QR code</legend>
          <Field label="Text at the top" help="Optional. A welcome line or a short notice.">
            <textarea name="header" defaultValue={fields.header} maxLength={TEXT_MAX} rows={2} className="qd-input py-2" />
          </Field>
          <Field label="Text at the bottom" help="Optional. Prints under the QR code.">
            <textarea name="footer" defaultValue={fields.footer} maxLength={TEXT_MAX} rows={2} className="qd-input py-2" />
          </Field>
          <label className="flex items-center gap-2 text-table font-semibold text-ink tablet:col-span-2">
            <input type="checkbox" name="qr_enabled" defaultChecked={qrEnabled} className="qd-check" />
            {t("QR code at the bottom of every {token} and slip")}
          </label>
          <div className="tablet:col-span-2">
            <Field label="QR code opens this link" help="Any https link: a feedback form, a review page, an offer, your website. Scans are counted in reports.">
              <TextInput name="qr_destination" type="url" defaultValue={qrDestination} placeholder="https://" maxLength={500} required={live.qrOn} />
            </Field>
          </div>
        </fieldset>
        {canEdit ? <SaveBar dirty={dirty} pending={pending} state={state} onDiscard={discard} /> : null}
      </div>

      <aside className="flex flex-col items-center gap-2 desktop:sticky desktop:top-0" aria-label="Preview">
        <p className="text-caption font-semibold uppercase tracking-wide text-ink-3">Preview, 80 mm</p>
        <div className="qd-receipt rounded-sm px-[4mm] py-[4mm] shadow-md ring-1 ring-line" data-testid="token-preview">
          <ReceiptHead head={head} fields={f} />
          {f.header ? <div className="meta pre">{f.header}</div> : null}
          <div className="label">{t("{Token}")}</div>
          <div className="num">012</div>
          {f.provider ? <div className="who">{sample.provider}</div> : null}
          {f.counter ? <div className="dest">{sample.counter}</div> : null}
          {f.hall ? <div className="meta">{sample.hall}</div> : null}
          {rows.length ? (<><hr className="rule" /><dl className="kv">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></>) : null}
          {live.qrOn || f.footer ? <hr className="rule" /> : null}
          {live.qrOn ? <div className="qr flex items-center justify-center border border-dashed border-black text-[2.8mm]">QR</div> : null}
          {f.footer ? <div className="foot pre">{f.footer}</div> : null}
        </div>
        <p className="max-w-[72mm] text-center text-caption text-ink-4">{t("Example {token}. Real {token_plural} show the real names and times.")}</p>
      </aside>
    </form>
  );
}
