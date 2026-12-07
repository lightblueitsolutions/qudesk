"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { saveLocationAction, type ActionState } from "@/app/actions/admin";
import { Field, TextInput } from "@/components/ui/field";
import { PhoneInput } from "@/components/ui/phone-input";
import { createT, type Labels } from "@/lib/labels/format";
import { DATE_FORMATS, zoneOptions } from "@/lib/time/zones";
import { SaveBar, useDirty } from "./save-bar";

export interface LocationValues {
  id?: string; location_code?: string; name?: string; day_start_hour?: number; token_start?: number;
  address_line1?: string | null; address_line2?: string | null; city?: string | null; region?: string | null; postal_code?: string | null;
  address_country?: string; country?: string | null; country_code?: string | null; time_zone?: string | null; time_format?: string | null; date_format?: string | null;
  phone?: string | null; local_name?: string | null; short_name?: string | null;
}

/** Which tab of the {location} page the form is on; "all" for the Add sheet. */
export type LocationPart = "details" | "address" | "regional" | "all";

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid grid-cols-1 gap-4 rounded-panel border border-line bg-surface p-4 tablet:grid-cols-2">
      <legend className="px-1 text-caption font-semibold uppercase tracking-wide text-ink-3">{title}</legend>
      {children}
    </fieldset>
  );
}

/**
 * A {location}'s details, address and regional overrides (LBIT D4: empty = inherit the
 * organisation's value). On the {location} page each tab shows one part; the save action only
 * changes the fields it receives. Fields the user may not change are disabled.
 */
export function LocationForm({ loc, canDetails, canRegional, idLabel, onSaved, labels, countryCode, part = "all" }: {
  labels: Labels; countryCode?: string; part?: LocationPart;
  loc: LocationValues; canDetails: boolean; canRegional: boolean; idLabel: string; onSaved?: () => void;
}) {
  const [state, action, pending] = useActionState(saveLocationAction, {} as ActionState);
  const [cid, setCid] = useState(() => crypto.randomUUID());
  const ref = useRef<HTMLFormElement>(null);
  const { dirty, discard } = useDirty(ref, state.at);
  useEffect(() => { if (state.ok) onSaved?.(); }, [state, onSaved]);
  const t = createT(labels);
  const orgDefault = t("{Organisation} default");
  const d = !canDetails;
  const r = !canRegional;
  const show = (p: LocationPart) => part === "all" || part === p;
  const canSave = (show("details") || show("address")) ? canDetails || (show("regional") && canRegional) : canRegional;

  return (
    <form ref={ref} action={(f) => { action(f); setCid(crypto.randomUUID()); }} className="flex flex-col gap-4">
      <input type="hidden" name="cid" value={cid} />
      {loc.id ? <input type="hidden" name="id" value={loc.id} /> : null}

      {show("details") ? (
        <>
          <Group title="Names">
            <Field label="Name" help="The full name, in English.">
              <TextInput name="name" defaultValue={loc.name} required maxLength={120} disabled={d} />
            </Field>
            {loc.id ? <Field label="Short name" help={t("Up to 24 letters. Used wherever space is tight: the top bar, menus and page titles. Empty uses the full name.")}>
              <TextInput name="short_name" defaultValue={loc.short_name ?? ""} maxLength={24} disabled={d} />
            </Field> : null}
            {loc.id ? <Field label="Name in the local language" help={t("Optional. For example the Malayalam name. Can print on the {token} under the English name.")}>
              <TextInput name="local_name" defaultValue={loc.local_name ?? ""} maxLength={120} disabled={d} lang="ml" />
            </Field> : null}
            <Field label={idLabel} help={loc.id ? t("Must match the {organisation}'s ID format and differ from every other {location}.") : "Leave empty to use the next free number."}>
              <TextInput name="location_code" defaultValue={loc.location_code} disabled={d} className="figures uppercase" maxLength={10} />
            </Field>
          </Group>
          <Group title={t("Phone and the {location}'s day")}>
            {loc.id ? <Field label="Phone number" help={t("Printed on {token_plural} and slips, so {person_plural} can call this {location}.")}>
              {d ? <TextInput defaultValue={loc.phone ?? ""} disabled className="figures" /> : <PhoneInput defaultValue={loc.phone} defaultCode={countryCode ?? "+91"} />}
            </Field> : null}
            <Field label="Day starts at (hour, 0 to 12)" help={t("{Visit_plural} before this hour count towards the previous day.")}>
              <TextInput name="day_start_hour" type="number" min={0} max={12} defaultValue={loc.day_start_hour ?? 4} disabled={d} />
            </Field>
            <Field label={t("First {token} number each day")}>
              <TextInput name="token_start" type="number" min={1} max={9999} defaultValue={loc.token_start ?? 1} disabled={d} />
            </Field>
          </Group>
        </>
      ) : null}

      {show("address") ? (
        <Group title="Address">
          <Field label="Address line 1" help="Building and street."><TextInput name="address_line1" defaultValue={loc.address_line1 ?? ""} maxLength={200} disabled={d} /></Field>
          <Field label="Address line 2" help="Area or landmark. Optional."><TextInput name="address_line2" defaultValue={loc.address_line2 ?? ""} maxLength={200} disabled={d} /></Field>
          <Field label="City"><TextInput name="city" defaultValue={loc.city ?? ""} maxLength={100} disabled={d} /></Field>
          <Field label="State or region"><TextInput name="region" defaultValue={loc.region ?? ""} maxLength={100} disabled={d} /></Field>
          <Field label="Postal code (PIN)"><TextInput name="postal_code" defaultValue={loc.postal_code ?? ""} maxLength={20} disabled={d} className="figures" /></Field>
          <Field label="Country" help="Two letters, for example IN."><TextInput name="address_country" defaultValue={loc.address_country ?? "IN"} pattern="[A-Z]{2}" maxLength={2} disabled={d} className="uppercase" /></Field>
          {part !== "all" ? <p className="text-caption text-ink-3 tablet:col-span-2">{t("Choose which of these lines print at the top of each {token} on the Printing tab.")}</p> : null}
        </Group>
      ) : null}

      {show("regional") ? (
        <Group title={t("Regional · empty uses the {organisation}'s value")}>
          <Field label="Time zone">
            <select name="time_zone" defaultValue={loc.time_zone ?? ""} className="qd-select" disabled={r}>
              <option value="">{orgDefault}</option>
              {zoneOptions(loc.time_zone).map((z) => <option key={z} value={z}>{z}</option>)}
            </select>
          </Field>
          <Field label="Clock">
            <select name="time_format" defaultValue={loc.time_format ?? ""} className="qd-select" disabled={r}>
              <option value="">{orgDefault}</option>
              <option value="12h">12-hour (2:30 pm)</option>
              <option value="24h">24-hour (14:30)</option>
            </select>
          </Field>
          <Field label="Date format">
            <select name="date_format" defaultValue={loc.date_format ?? ""} className="qd-select" disabled={r}>
              <option value="">{orgDefault}</option>
              {DATE_FORMATS.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </Field>
          <Field label="Country"><TextInput name="country" defaultValue={loc.country ?? ""} pattern="[A-Z]{2}" maxLength={2} disabled={r} className="uppercase" placeholder={orgDefault} /></Field>
          <Field label="Phone country code"><TextInput name="country_code" defaultValue={loc.country_code ?? ""} pattern="\+[1-9][0-9]{0,3}" disabled={r} className="figures" placeholder={orgDefault} /></Field>
        </Group>
      ) : null}

      {canSave ? <SaveBar dirty={dirty} pending={pending} state={state} onDiscard={discard} saveLabel={loc.id ? "Save changes" : t("Add {location}")} /> : null}
    </form>
  );
}
