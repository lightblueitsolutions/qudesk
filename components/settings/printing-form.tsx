"use client";

import { useActionState, useState } from "react";
import { savePrintingAction, type ActionState } from "@/app/actions/admin";
import { Field, TextInput } from "@/components/ui/field";
import { FormStatus } from "@/components/ui/form-status";
import { createT, type Labels } from "@/lib/labels/format";
import { TEXT_MAX, type TokenFields, type TokenSwitch } from "@/lib/print/token-fields";

const newCids = () => [0, 1, 2, 3].map(() => crypto.randomUUID());

/**
 * Settings, {location}, Printing (D-0125): which lines the 80 mm {token} prints, the
 * tenant's own top and bottom text, and the QR code at the bottom of every print.
 */
export function PrintingForm({ labels, locationId, fields, showsWait, qrEnabled, qrDestination, canEdit }: {
  labels: Labels; locationId: string; fields: TokenFields; showsWait: boolean; qrEnabled: boolean; qrDestination: string; canEdit: boolean;
}) {
  const [state, action, pending] = useActionState(savePrintingAction, {} as ActionState);
  const [cids, setCids] = useState(newCids);
  const [qrOn, setQrOn] = useState(qrEnabled);
  const t = createT(labels);
  const d = !canEdit;
  const lines: [TokenSwitch | "shows_wait", string, boolean][] = [
    ["provider", t("{Provider} name"), fields.provider],
    ["counter", t("{Counter} name"), fields.counter],
    ["hall", t("{Hall} name"), fields.hall],
    ["booked", t("{Booking} date and time"), fields.booked],
    ["time", "Check-in time", fields.time],
    ["shows_wait", "Approximate waiting time", showsWait],
    ["ahead", t("How many are ahead"), fields.ahead],
    ["organisation", t("{Organisation} name"), fields.organisation],
  ];
  return (
    <form action={(f) => { action(f); setCids(newCids()); }} className="flex flex-col gap-5">
      <input type="hidden" name="location_id" value={locationId} />
      {cids.map((c, i) => <input key={i} type="hidden" name={`cid_${i}`} value={c} />)}
      <fieldset className="flex flex-col gap-2" disabled={d}>
        <legend className="mb-2 text-caption font-semibold uppercase tracking-wide text-ink-3">{t("Lines on the {token}")}</legend>
        <p className="text-caption text-ink-3">{t("The {token} number is always first and largest. The {location} name and phone number always print.")}</p>
        <div className="grid grid-cols-1 gap-2 tablet:grid-cols-2">
          {lines.map(([name, label, on]) => (
            <label key={name} className="flex items-center gap-2 text-table text-ink">
              <input type="checkbox" name={name} defaultChecked={on} className="qd-check" />{label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2">
        <Field label="Text at the top" help="Optional. A welcome line or a short notice.">
          <textarea name="header" defaultValue={fields.header} maxLength={TEXT_MAX} rows={2} className="qd-input py-2" disabled={d} />
        </Field>
        <Field label="Text at the bottom" help="Optional. For example: Scan to share a complaint or feedback. Prints under the QR code.">
          <textarea name="footer" defaultValue={fields.footer} maxLength={TEXT_MAX} rows={2} className="qd-input py-2" disabled={d} />
        </Field>
      </div>
      <fieldset className="flex flex-col gap-3 border-t border-line pt-4" disabled={d}>
        <legend className="sr-only">QR code</legend>
        <label className="flex items-center gap-2 text-table font-semibold text-ink">
          <input type="checkbox" name="qr_enabled" checked={qrOn} onChange={(e) => setQrOn(e.target.checked)} className="qd-check" />
          {t("QR code at the bottom of every {token} and slip")}
        </label>
        <Field label="QR code opens this link"
          help="Any https link: a complaint or feedback form, a review page, an offer, your website. Scans are counted in reports.">
          <TextInput name="qr_destination" type="url" defaultValue={qrDestination} placeholder="https://" maxLength={500} required={qrOn} />
        </Field>
      </fieldset>
      {canEdit ? (
        <div className="flex items-center gap-3 border-t border-line pt-4">
          <button type="submit" className="qd-btn qd-btn--primary" disabled={pending}>Save</button>
          <FormStatus state={state} />
        </div>
      ) : null}
    </form>
  );
}
