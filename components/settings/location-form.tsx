"use client";

import { useActionState, useEffect, useState } from "react";
import { saveLocationAction, type ActionState } from "@/app/actions/admin";
import { Field, TextInput } from "@/components/ui/field";
import { PhoneInput } from "@/components/ui/phone-input";
import { FormStatus } from "@/components/ui/form-status";
import { createT, type Labels } from "@/lib/labels/format";
import { DATE_FORMATS, TIME_ZONES } from "@/lib/time/zones";

export interface LocationValues {
  id?: string; location_code?: string; name?: string; day_start_hour?: number; token_start?: number;
  address_line1?: string | null; address_line2?: string | null; city?: string | null; region?: string | null; postal_code?: string | null;
  address_country?: string; country?: string | null; country_code?: string | null; time_zone?: string | null; time_format?: string | null; date_format?: string | null;
  phone?: string | null; local_name?: string | null; short_name?: string | null;
}

/**
 * A location's details, address and regional overrides (LBIT D4: empty = inherit the
 * organisation's value). Fields the user may not change are disabled.
 */
export function LocationForm({ loc, canDetails, canRegional, idLabel, onSaved, labels, countryCode }: {
  labels: Labels; countryCode?: string;
  loc: LocationValues; canDetails: boolean; canRegional: boolean; idLabel: string; onSaved?: () => void;
}) {
  const [state, action, pending] = useActionState(saveLocationAction, {} as ActionState);
  const [cid, setCid] = useState(() => crypto.randomUUID());
  useEffect(() => { if (state.ok) onSaved?.(); }, [state, onSaved]);
  const t = createT(labels);
  const orgDefault = t("{Organisation} default");
  const d = !canDetails;
  const r = !canRegional;
  return (
    <form action={(f) => { action(f); setCid(crypto.randomUUID()); }} className="grid grid-cols-1 gap-4 tablet:grid-cols-2">
      <input type="hidden" name="cid" value={cid} />
      {loc.id ? <input type="hidden" name="id" value={loc.id} /> : null}
<h3 className="text-caption font-semibold uppercase tracking-wide text-ink-3 tablet:col-span-2">Details</h3>
      <Field label="Name"><TextInput name="name" defaultValue={loc.name} required maxLength={120} disabled={d} /></Field>
      <Field label="Name in local language" help={t("Optional. For example the Malayalam name. Can print on the {token} under the English name.")}>
        <TextInput name="local_name" defaultValue={loc.local_name ?? ""} maxLength={120} disabled={d} lang="ml" />
      </Field>
      {loc.id ? <Field label="Short name" help={t("Optional, up to 24 letters. Shown wherever the {location} appears in short form: the menu, the top bar and page titles. Empty uses the full name.")}>
        <TextInput name="short_name" defaultValue={loc.short_name ?? ""} maxLength={24} disabled={d} />
      </Field> : null}
      <Field label={idLabel} help={loc.id ? t("Must match the {organisation}'s ID format and differ from every other {location}.") : "Leave empty to use the next free number."}>
        <TextInput name="location_code" defaultValue={loc.location_code} disabled={d} className="figures uppercase" maxLength={10} />
      </Field>
      <Field label="Day starts at (hour)" help={t("{Visit_plural} before this hour count towards the previous day.")}><TextInput name="day_start_hour" type="number" min={0} max={12} defaultValue={loc.day_start_hour ?? 4} disabled={d} /></Field>
      <Field label={t("First {token} number each day")}><TextInput name="token_start" type="number" min={1} max={9999} defaultValue={loc.token_start ?? 1} disabled={d} /></Field>
      {loc.id ? <Field label="Phone number" help={t("Printed on every {token} and slip, so {person_plural} can call this {location}.")}>
        {d ? <TextInput defaultValue={loc.phone ?? ""} disabled className="figures" /> : <PhoneInput defaultValue={loc.phone} defaultCode={countryCode ?? "+91"} />}
      </Field> : null}
<h3 className="border-t border-line pt-4 text-caption font-semibold uppercase tracking-wide text-ink-3 tablet:col-span-2">Address</h3>
      <Field label="Address line 1"><TextInput name="address_line1" defaultValue={loc.address_line1 ?? ""} disabled={d} /></Field>
      <Field label="Address line 2"><TextInput name="address_line2" defaultValue={loc.address_line2 ?? ""} disabled={d} /></Field>
      <Field label="City"><TextInput name="city" defaultValue={loc.city ?? ""} disabled={d} /></Field>
      <Field label="State or region"><TextInput name="region" defaultValue={loc.region ?? ""} disabled={d} /></Field>
      <Field label="Postal code"><TextInput name="postal_code" defaultValue={loc.postal_code ?? ""} disabled={d} /></Field>
      <Field label="Address country"><TextInput name="address_country" defaultValue={loc.address_country ?? "IN"} pattern="[A-Z]{2}" maxLength={2} disabled={d} /></Field>
      <h3 className="border-t border-line pt-4 text-caption font-semibold uppercase tracking-wide text-ink-3 tablet:col-span-2">{t("Regional · empty uses the {organisation}'s value")}</h3>
      <Field label="Time zone">
        <select name="time_zone" defaultValue={loc.time_zone ?? ""} className="qd-select" disabled={r}>
          <option value="">{orgDefault}</option>
          {TIME_ZONES.map((z) => <option key={z} value={z}>{z}</option>)}
        </select>
      </Field>
      <Field label="Clock">
        <select name="time_format" defaultValue={loc.time_format ?? ""} className="qd-select" disabled={r}>
          <option value="">{orgDefault}</option>
          <option value="12h">12-hour</option>
          <option value="24h">24-hour</option>
        </select>
      </Field>
      <Field label="Date format">
        <select name="date_format" defaultValue={loc.date_format ?? ""} className="qd-select" disabled={r}>
          <option value="">{orgDefault}</option>
          {DATE_FORMATS.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
      </Field>
      <Field label="Country"><TextInput name="country" defaultValue={loc.country ?? ""} pattern="[A-Z]{2}" maxLength={2} disabled={r} /></Field>
      <Field label="Phone country code"><TextInput name="country_code" defaultValue={loc.country_code ?? ""} pattern="\+[1-9][0-9]{0,3}" disabled={r} className="figures" /></Field>
      {canDetails || canRegional ? (
        <div className="flex items-center gap-3 border-t border-line pt-4 tablet:col-span-2">
          <button type="submit" className="qd-btn qd-btn--primary" disabled={pending}>Save</button>
          <FormStatus state={state} />
        </div>
      ) : null}
    </form>
  );
}
