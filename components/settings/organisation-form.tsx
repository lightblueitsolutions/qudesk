"use client";

import { useActionState, useState } from "react";
import { saveOrganisationAction, type ActionState } from "@/app/actions/admin";
import { Field, TextInput } from "@/components/ui/field";
import { FormStatus } from "@/components/ui/form-status";
import { createT, type Labels } from "@/lib/labels/format";
import { DATE_FORMATS, TIME_ZONES } from "@/lib/time/zones";

export interface OrgValues {
  name: string; org_number: string; location_word: string; location_word_plural: string; location_id_format: string;
  location_id_width: number; default_country: string; default_country_code: string; default_time_zone: string;
  default_time_format: string; default_date_format: string; theme_colour: string | null;
}

/** Organisation identity and regional defaults (07 §3.1; LBIT Part D). */
export function OrganisationForm({ org, hasLocations, canEdit, labels }: { org: OrgValues; hasLocations: boolean; canEdit: boolean; labels: Labels }) {
  const t = createT(labels);
  const [state, action, pending] = useActionState(saveOrganisationAction, {} as ActionState);
  const [cid, setCid] = useState(() => crypto.randomUUID());
  return (
    <form action={(f) => { action(f); setCid(crypto.randomUUID()); }} className="grid grid-cols-1 gap-4 tablet:grid-cols-2">
      <input type="hidden" name="cid" value={cid} />
<h3 className="text-caption font-semibold uppercase tracking-wide text-ink-3 tablet:col-span-2">Identity</h3>
      <Field label={t("{Organisation} name")}><TextInput name="name" defaultValue={org.name} required maxLength={120} disabled={!canEdit} /></Field>
      <Field label={t("{Organisation} ID")} help="Assigned by the platform; it never changes."><TextInput defaultValue={org.org_number} disabled className="figures" /></Field>
<h3 className="border-t border-line pt-4 text-caption font-semibold uppercase tracking-wide text-ink-3 tablet:col-span-2">{t("What you call a {location}")}</h3>
      <Field label="Word for a branch" help="Shown everywhere: menus, roles, exports and messages."><TextInput name="location_word" defaultValue={org.location_word} required maxLength={30} disabled={!canEdit} /></Field>
      <Field label="Plural"><TextInput name="location_word_plural" defaultValue={org.location_word_plural} required maxLength={30} disabled={!canEdit} /></Field>
      <Field label="ID format" help={hasLocations ? t("Existing {location} IDs move to the new format; numbers are re-padded.") : undefined}>
        <select name="location_id_format" defaultValue={org.location_id_format} className="qd-select" disabled={!canEdit}>
          <option value="numeric">Numbers (zero-padded)</option>
          <option value="letters">Letters</option>
          <option value="alphanumeric">Letters and numbers</option>
        </select>
      </Field>
      <Field label="Digits (numbers format)"><TextInput name="location_id_width" type="number" min={2} max={6} defaultValue={org.location_id_width} disabled={!canEdit} /></Field>
<h3 className="border-t border-line pt-4 text-caption font-semibold uppercase tracking-wide text-ink-3 tablet:col-span-2">Regional defaults</h3>
      <Field label="Country"><TextInput name="default_country" defaultValue={org.default_country} pattern="[A-Z]{2}" maxLength={2} disabled={!canEdit} /></Field>
      <Field label="Phone country code"><TextInput name="default_country_code" defaultValue={org.default_country_code} pattern="\+[1-9][0-9]{0,3}" disabled={!canEdit} className="figures" /></Field>
      <Field label="Time zone">
        <select name="default_time_zone" defaultValue={org.default_time_zone} className="qd-select" disabled={!canEdit}>
          {TIME_ZONES.map((z) => <option key={z} value={z}>{z}</option>)}
        </select>
      </Field>
      <Field label="Clock">
        <select name="default_time_format" defaultValue={org.default_time_format} className="qd-select" disabled={!canEdit}>
          <option value="12h">12-hour</option>
          <option value="24h">24-hour</option>
        </select>
      </Field>
      <Field label="Date format">
        <select name="default_date_format" defaultValue={org.default_date_format} className="qd-select" disabled={!canEdit}>
          {DATE_FORMATS.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </Field>
      <Field label="Brand colour (optional)" help="A hex colour: a hash sign and six digits or letters A to F."><TextInput name="theme_colour" defaultValue={org.theme_colour ?? ""} pattern="#[0-9a-fA-F]{6}" disabled={!canEdit} className="figures" /></Field>
      {canEdit ? (
        <div className="flex items-center gap-3 border-t border-line pt-4 tablet:col-span-2">
          <button type="submit" className="qd-btn qd-btn--primary" disabled={pending}>Save</button>
          <FormStatus state={state} />
        </div>
      ) : null}
    </form>
  );
}
