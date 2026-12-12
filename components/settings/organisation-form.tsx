"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { saveOrganisationAction, type ActionState } from "@/app/actions/admin";
import { Field, TextInput } from "@/components/ui/field";
import { AddressFields } from "@/components/ui/address-fields";
import { PhoneInput } from "@/components/ui/phone-input";
import { countries, dialFor } from "@/lib/regions/countries";
import { subdivisions } from "@/lib/regions/subdivisions";
import { currencies, currencyFor } from "@/lib/regions/currencies";
import { createT, type Labels } from "@/lib/labels/format";
import { DATE_FORMATS, zoneOptions } from "@/lib/time/zones";
import { BRAND_HEX, DEFAULT_BRAND_HEX } from "@/lib/theme/brand-colour";
import { idExamples } from "@/lib/settings/location-id";
import { LOCATION_WORD_PRESETS, presetOf } from "@/lib/settings/location-words";
import { FormRow, SettingsCard } from "./layout";
import { SaveBar, useDirty } from "./save-bar";

export interface OrgValues {
  name: string; org_number: string; location_word: string; location_word_plural: string; location_id_format: string;
  location_id_width: number; default_country: string; default_country_code: string; default_time_zone: string;
  default_time_format: string; default_date_format: string; theme_colour: string | null;
  default_region: string | null; support_name: string | null; support_email: string | null; support_phone: string | null;
  address_line1: string | null; address_line2: string | null; address_line3: string | null; city: string | null; region: string | null;
  postal_code: string | null; address_country: string | null; default_currency: string;
}


/**
 * Settings, {Organisation} details (07 §3.1; revamp D-0130): one form in cards, saved with one
 * bar. Only the platform's 10-digit ID is fixed (it sits in the header above); everything else
 * is editable and shows everywhere as soon as it is saved (D-0127, D-0128).
 */
export function OrganisationForm({ org, hasLocations, canEdit, labels }: { org: OrgValues; hasLocations: boolean; canEdit: boolean; labels: Labels }) {
  const t = createT(labels);
  const [state, action, saving] = useActionState(saveOrganisationAction, {} as ActionState);
  const [submitting, startSubmit] = useTransition();
  const pending = saving || submitting;
  const [cid, setCid] = useState(() => crypto.randomUUID());
  const ref = useRef<HTMLFormElement>(null);
  const { dirty, discard } = useDirty(ref, state.at);
  // Live examples follow the form, including after Discard.
  const [v, setV] = useState({ word: org.location_word, plural: org.location_word_plural, format: org.location_id_format, width: org.location_id_width, colour: org.theme_colour ?? "" });
  const read = () => {
    const f = ref.current;
    if (!f) return;
    const g = (n: string) => String(new FormData(f).get(n) ?? "");
    setV({ word: g("location_word"), plural: g("location_word_plural"), format: g("location_id_format"), width: Number(g("location_id_width")) || 2, colour: g("theme_colour") });
  };
  const d = !canEdit;
  const [country, setCountry] = useState(org.default_country);
  const [dial, setDial] = useState(org.default_country_code);
  const [region, setRegion] = useState(org.default_region ?? "");
  const [currency, setCurrency] = useState(org.default_currency);
  const states = subdivisions(country);
  const [resetKey, setResetKey] = useState(0);
  const colourOk = BRAND_HEX.test(v.colour);
  const setColour = (c: string) => {
    const input = ref.current?.elements.namedItem("theme_colour") as HTMLInputElement | null;
    if (!input) return;
    input.value = c;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };

  return (
    // Submitted by hand, not through the form's action prop, so a refused save keeps what was typed
    // and chosen (a form action resets every field afterwards, success or not).
    <form ref={ref} onChange={read} onInput={read} className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        startSubmit(() => { action(f); setCid(crypto.randomUUID()); });
      }}
      onReset={() => { setCountry(org.default_country); setDial(org.default_country_code); setRegion(org.default_region ?? ""); setCurrency(org.default_currency); setResetKey((k) => k + 1); }}>
      <input type="hidden" name="cid" value={cid} />

      <SettingsCard title="Name and colour" description={t("How your {organisation} appears to your team")} flush>
        <FormRow label={t("{Organisation} name")} help="Shown in the top bar's selector and on reports.">
          <TextInput name="name" defaultValue={org.name} required maxLength={120} disabled={d} aria-label={t("{Organisation} name")} />
        </FormRow>
        <FormRow label="Brand colour" help="Optional. Tints buttons and highlights. Leave empty for the QuDesk colour.">
          <div className="flex flex-wrap items-center gap-2">
            <input type="color" aria-label="Pick a colour" value={colourOk ? v.colour : DEFAULT_BRAND_HEX.toLowerCase()} disabled={d}
              onChange={(e) => setColour(e.target.value)} className="h-10 w-12 cursor-pointer rounded-control border border-line bg-surface p-1" />
            <TextInput name="theme_colour" defaultValue={org.theme_colour ?? ""} pattern="#[0-9a-fA-F]{6}" placeholder={DEFAULT_BRAND_HEX} disabled={d}
              className="figures w-32! uppercase" aria-label="Brand colour" />
            {v.colour ? <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => setColour("")} disabled={d}>Use the QuDesk colour</button> : null}
            {colourOk ? <span className="inline-flex h-8 items-center rounded-control px-3 text-small font-semibold text-white" style={{ background: v.colour }}>Example button</span> : null}
          </div>
        </FormRow>
      </SettingsCard>

      <SettingsCard title={t("What you call a {location}")} description="Your word appears in every menu, role name, export and message" flush>
        <FormRow label="Common words" help="Pick one, or choose Your own word and type it below.">
          <select className="qd-select" disabled={d} aria-label="Common words" value={presetOf(v.word, v.plural)}
            onChange={(e) => {
              const p = LOCATION_WORD_PRESETS.find((x) => x.word === e.target.value);
              if (!p) { (ref.current?.elements.namedItem("location_word") as HTMLInputElement | null)?.select(); return; }
              for (const [name, val] of [["location_word", p.word], ["location_word_plural", p.plural]] as const) {
                const input = ref.current?.elements.namedItem(name) as HTMLInputElement | null;
                if (!input) continue;
                input.value = val;
                input.dispatchEvent(new Event("input", { bubbles: true }));
              }
            }}>
            {LOCATION_WORD_PRESETS.map((p) => <option key={p.word} value={p.word}>{p.word}</option>)}
            <option value="custom">Your own word</option>
          </select>
        </FormRow>
        <FormRow label="Word for one" help="Any word except Brand.">
          <TextInput name="location_word" defaultValue={org.location_word} required maxLength={30} disabled={d} aria-label="Word for one" />
        </FormRow>
        <FormRow label="Word for many">
          <TextInput name="location_word_plural" defaultValue={org.location_word_plural} required maxLength={30} disabled={d} aria-label="Word for many" />
        </FormRow>
        <Example>
          <Chip>Add {v.word || "…"}</Chip><Chip>All {v.plural || "…"}</Chip><Chip>{v.word || "…"} ID</Chip><Chip>{v.word || "…"} manager</Chip>
        </Example>
      </SettingsCard>

      <SettingsCard title={t("{Location} IDs")} description={t("The short code each {location} carries on screens, prints and exports")} flush>
        <FormRow label="Format" help={hasLocations ? t("Changing it moves existing {location} IDs to the new format; numbers are re-padded.") : undefined}>
          <select name="location_id_format" defaultValue={org.location_id_format} className="qd-select" disabled={d} aria-label="Format">
            <option value="numeric">Numbers (zero-padded, one after another)</option>
            <option value="letters">Letters</option>
            <option value="alphanumeric">Letters and numbers</option>
          </select>
        </FormRow>
        <FormRow label="Digits" help="For the numbers format, 2 to 6.">
          <TextInput name="location_id_width" type="number" min={2} max={6} defaultValue={org.location_id_width} disabled={d} className="w-24!" aria-label="Digits" />
        </FormRow>
        <Example><span className="figures text-ink">{idExamples(v.format, v.width)}</span></Example>
      </SettingsCard>

      <SettingsCard title="Support desk" description={t("Who your team and {person_plural} reach for help. Shown on every {user}'s profile page.")} flush>
        <div className="grid grid-cols-1 gap-4 p-4 tablet:grid-cols-3">
          <Field label="Support name" help="A person or a team."><TextInput name="support_name" defaultValue={org.support_name ?? ""} required minLength={2} maxLength={120} disabled={d} /></Field>
          <Field label="Support email"><TextInput name="support_email" type="email" defaultValue={org.support_email ?? ""} required maxLength={254} disabled={d} /></Field>
          <Field label="Support phone"><PhoneInput key={`p${resetKey}`} name="support_phone" ccName="support_phone_cc" defaultValue={org.support_phone} defaultCode={org.default_country_code} required disabled={d} /></Field>
        </div>
      </SettingsCard>

      <SettingsCard title="Registered address" flush>
        <div className="grid grid-cols-1 gap-4 p-4 tablet:grid-cols-2">
          <AddressFields key={`a${resetKey}`} value={org} defaultCountry={org.default_country} defaultRegion={org.default_region} disabled={d} />
        </div>
      </SettingsCard>

      <SettingsCard title="Regional defaults" description={t("Every {location} uses these unless it sets its own")} flush>
        <div className="grid grid-cols-1 gap-4 p-4 tablet:grid-cols-2 desktop:grid-cols-3">
          <Field label="Country" help="Choosing one fills in its phone code and currency, and clears the state.">
            <select name="default_country" value={country} className="qd-select" disabled={d}
              onChange={(e) => { setCountry(e.target.value); setDial(dialFor(e.target.value) ?? dial); setRegion(""); setCurrency(currencyFor(e.target.value) ?? currency); }}>
              {countries().map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="State or region">
            {states ? (
              <select name="default_region" value={region} onChange={(e) => setRegion(e.target.value)} className="qd-select" disabled={d} aria-label="State or region">
                <option value="">Not set</option>
                {states.map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}
              </select>
            ) : <TextInput name="default_region" value={region} onChange={(e) => setRegion(e.target.value)} maxLength={100} disabled={d} aria-label="State or region" />}
          </Field>
          <Field label="Phone country code" help="Pre-set from the country; change it only if your numbers use another code.">
            <TextInput name="default_country_code" value={dial} onChange={(e) => setDial(e.target.value)} pattern="\+[1-9][0-9]{0,3}" disabled={d} className="figures" />
          </Field>
          <Field label="Currency" help="Pre-set from the country. Shown wherever an amount needs one.">
            <select name="default_currency" value={currency} onChange={(e) => setCurrency(e.target.value)} className="qd-select" disabled={d} aria-label="Currency">
              {currencies(currency).map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
            </select>
          </Field>
          <Field label="Time zone">
            <select name="default_time_zone" defaultValue={org.default_time_zone} className="qd-select" disabled={d}>
              {zoneOptions(org.default_time_zone).map((z) => <option key={z} value={z}>{z}</option>)}
            </select>
          </Field>
          <Field label="Clock">
            <select name="default_time_format" defaultValue={org.default_time_format} className="qd-select" disabled={d}>
              <option value="12h">12-hour (2:30 pm)</option>
              <option value="24h">24-hour (14:30)</option>
            </select>
          </Field>
          <Field label="Date format">
            <select name="default_date_format" defaultValue={org.default_date_format} className="qd-select" disabled={d}>
              {DATE_FORMATS.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </Field>
        </div>
      </SettingsCard>

      {canEdit ? <SaveBar dirty={dirty} pending={pending} state={state} onDiscard={discard} /> : null}
    </form>
  );
}

function Example({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line bg-sunken px-4 py-3 text-small text-ink-3">
      <span className="font-semibold uppercase tracking-wide text-caption">Example</span>{children}
    </div>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex h-7 items-center rounded-full border border-line bg-surface px-3 text-small text-ink">{children}</span>;
}
