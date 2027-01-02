"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { saveOrganisationAction, type ActionState } from "@/lib/admin/actions";
import { Field, TextInput } from "@/components/ui/field";
import { AddressFields } from "@/components/ui/address-fields";
import { PhoneInput } from "@/components/ui/phone-input";
import { CountryOptions, CurrencyOptions, ZoneOptions } from "@/components/ui/long-options";
import { dialFor } from "@/lib/regions/countries";
import { subdivisions } from "@/lib/regions/subdivisions";
import { currencyFor } from "@/lib/regions/currencies";
import { createT, type Labels } from "@/lib/labels/format";
import { DATE_FORMATS } from "@/lib/time/zones";
import { BRAND_HEX, DEFAULT_BRAND_HEX } from "@/lib/theme/brand-colour";
import { MONTHS, usualYearStart } from "@/lib/regions/financial-year";
import { HEAD_WORD_PRESETS, LOCATION_WORD_PRESETS, presetOf } from "@/lib/settings/location-words";
import { SettingsCard } from "./layout";
import { orLineLost } from "@/lib/ui/submit";
import { SaveBar, useDirty } from "./save-bar";

export interface OrgValues {
  name: string; org_number: string; location_word: string; location_word_plural: string;
  default_country: string; default_country_code: string; default_time_zone: string;
  default_time_format: string; default_date_format: string; theme_colour: string | null;
  default_region: string | null; support_name: string | null; support_email: string | null; support_phone: string | null;
  address_line1: string | null; address_line2: string | null; address_line3: string | null; city: string | null; region: string | null;
  postal_code: string | null; address_country: string | null; default_currency: string; financial_year_start: number | null;
  /** The word of the whole organisation, not the one a single location may have. */
  location_head: string; location_head_plural: string;
}


/**
 * Settings, {Organisation} details (07 §3.1; revamp D-0130): one form in cards, saved with one
 * bar. Only the platform's 10-digit ID is fixed (it sits in the header above); everything else
 * is editable and shows everywhere as soon as it is saved (D-0127, D-0128).
 */
export function OrganisationForm({ org, canEdit, labels, logo, after }: {
  org: OrgValues; canEdit: boolean; labels: Labels; /** The logo card, beside the name. */ logo?: React.ReactNode; /** What stands between the form and its bar. */ after?: React.ReactNode;
}) {
  const t = createT(labels);
  const [state, action, saving] = useActionState(orLineLost(saveOrganisationAction), {} as ActionState);
  const [submitting, startSubmit] = useTransition();
  const pending = saving || submitting;
  const [cid, setCid] = useState(() => crypto.randomUUID());
  const ref = useRef<HTMLFormElement>(null);
  const { dirty, discard } = useDirty(ref, state);
  // Live examples follow the form, including after Discard.
  const head = { word: org.location_head, plural: org.location_head_plural };
  const [v, setV] = useState({ word: org.location_word, plural: org.location_word_plural, colour: org.theme_colour ?? "", head: head.word, heads: head.plural });
  const read = () => {
    const f = ref.current;
    if (!f) return;
    const g = (n: string) => String(new FormData(f).get(n) ?? "");
    setV({ word: g("location_word"), plural: g("location_word_plural"), colour: g("theme_colour"), head: g("location_head"), heads: g("location_head_plural") });
  };
  const d = !canEdit;
  const [country, setCountry] = useState(org.default_country);
  const [dial, setDial] = useState(org.default_country_code);
  const [region, setRegion] = useState(org.default_region ?? "");
  const [currency, setCurrency] = useState(org.default_currency);
  const savedYearStart = org.financial_year_start ?? usualYearStart(org.default_country);
  const [yearStart, setYearStart] = useState(savedYearStart);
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
    <div className="qd-form">
    <form id="organisation-form" ref={ref} onChange={read} onInput={read} className="grid gap-4 mid:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        startSubmit(() => { action(f); setCid(crypto.randomUUID()); });
      }}
      onReset={() => { setCountry(org.default_country); setDial(org.default_country_code); setRegion(org.default_region ?? ""); setCurrency(org.default_currency); setYearStart(savedYearStart); setResetKey((k) => k + 1); }}>
      <input type="hidden" name="cid" value={cid} />
      <input type="hidden" name="was:location_head" value={JSON.stringify([head.word, head.plural])} />
      <input type="hidden" name="was:financial_year_start" value={org.financial_year_start ?? ""} />

      <SettingsCard title="Name and colour" description={t("How your {organisation} appears to your team")}>
        <div className="flex flex-col gap-4">
          <Field label={t("{Organisation} name")} help="Shown in the top bar's selector and on reports.">
            <TextInput name="name" defaultValue={org.name} required maxLength={120} disabled={d} aria-label={t("{Organisation} name")} />
          </Field>
          <div className="qd-field">
            <span className="qd-label">Brand colour</span>
            <div className="flex flex-wrap items-center gap-2">
              <input type="color" aria-label="Pick a colour" value={colourOk ? v.colour : DEFAULT_BRAND_HEX.toLowerCase()} disabled={d}
                onChange={(e) => setColour(e.target.value)} className="h-9 w-12 cursor-pointer rounded-control border border-line-control bg-surface p-1" />
              <TextInput name="theme_colour" defaultValue={org.theme_colour ?? ""} pattern="#[0-9a-fA-F]{6}" placeholder={DEFAULT_BRAND_HEX} disabled={d}
                className="figures w-28! uppercase" aria-label="Brand colour" />
              {v.colour ? <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setColour("")} disabled={d}>Use the QuDesk colour</button> : null}
              {colourOk ? <span className="inline-flex h-9 items-center rounded-control px-3.5 font-medium text-white" style={{ background: v.colour }}>Example button</span> : null}
            </div>
            <span className="qd-help">Optional. Tints buttons and highlights. Leave empty for the QuDesk colour.</span>
          </div>
        </div>
      </SettingsCard>
      {logo}

      <SettingsCard title={t("What you call a {location}")} description="Your word appears in every menu, role name, export and message">
        <div className="grid grid-cols-2 gap-4">
          <div className="col-span-2">
            <Field label="Common words" help="Pick one, or choose Your own word and type it below.">
              <WordPresets label="Common words" presets={LOCATION_WORD_PRESETS} word={v.word} plural={v.plural} names={["location_word", "location_word_plural"]} form={ref} disabled={d} />
            </Field>
          </div>
          <Field label="Word for one" help="Any word except Brand.">
            <TextInput name="location_word" defaultValue={org.location_word} required maxLength={30} disabled={d} aria-label="Word for one" />
          </Field>
          <Field label="Word for many">
            <TextInput name="location_word_plural" defaultValue={org.location_word_plural} required maxLength={30} disabled={d} aria-label="Word for many" />
          </Field>
          <Example>
            <Chip>Add {v.word || "…"}</Chip><Chip>All {v.plural || "…"}</Chip><Chip>{v.word || "…"} ID</Chip><Chip>{v.word || "…"} manager</Chip>
          </Example>
        </div>
      </SettingsCard>
      <SettingsCard title={t("Who runs a {location}")}>
        <div className="grid grid-cols-2 gap-4">
          <div className="col-span-2">
            <Field label="Common words" help="Pick one, or choose Your own word and type it below.">
              <WordPresets label={t("Common words for who runs a {location}")} presets={HEAD_WORD_PRESETS} word={v.head} plural={v.heads} names={["location_head", "location_head_plural"]} form={ref} disabled={d} />
            </Field>
          </div>
          <Field label="Word for one of them">
            <TextInput name="location_head" defaultValue={head.word} required maxLength={40} disabled={d} aria-label="Word for one of them" />
          </Field>
          <Field label="Word for many of them">
            <TextInput name="location_head_plural" defaultValue={head.plural} required maxLength={40} disabled={d} aria-label="Word for many of them" />
          </Field>
        </div>
      </SettingsCard>

      <SettingsCard title="Support desk" description={t("Who your team and {person_plural} reach for help. Shown on every {user}'s profile page.")}>
        <div className="grid grid-cols-1 gap-4">
          <Field label="Support name" help="A person or a team."><TextInput name="support_name" defaultValue={org.support_name ?? ""} required minLength={2} maxLength={120} disabled={d} /></Field>
          <Field label="Support email"><TextInput name="support_email" type="email" defaultValue={org.support_email ?? ""} required maxLength={254} disabled={d} /></Field>
          <Field label="Support phone"><PhoneInput key={`p${resetKey}`} name="support_phone" ccName="support_phone_cc" defaultValue={org.support_phone} defaultCode={org.default_country_code} required disabled={d} /></Field>
        </div>
      </SettingsCard>

      <SettingsCard title="Registered address">
        <div className="grid grid-cols-1 gap-4 phone-lg:grid-cols-2">
          <AddressFields key={`a${resetKey}`} value={org} defaultCountry={org.default_country} defaultRegion={org.default_region} disabled={d} />
        </div>
      </SettingsCard>

      <div className="mid:col-span-2">
      <SettingsCard title="Regional defaults" description={t("Every {location} uses these unless it sets its own")}>
        <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2 desktop:grid-cols-4">
          <Field label="Country" help="Choosing one fills in its phone code, currency and financial year, and clears the state.">
            <select name="default_country" value={country} className="qd-select" disabled={d}
              onChange={(e) => { setCountry(e.target.value); setDial(dialFor(e.target.value) ?? dial); setRegion(""); setCurrency(currencyFor(e.target.value) ?? currency); setYearStart(usualYearStart(e.target.value)); }}>
              <CountryOptions value={country} />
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
              <CurrencyOptions value={currency} />
            </select>
          </Field>
          <Field label="Financial year starts in" help="Pre-set from the country. Reports use it for This and Last financial year.">
            <select name="financial_year_start" value={yearStart} onChange={(e) => setYearStart(Number(e.target.value))} className="qd-select" disabled={d}>
              {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
          </Field>
          <Field label="Time zone">
            <select name="default_time_zone" defaultValue={org.default_time_zone} className="qd-select" disabled={d}>
              <ZoneOptions value={org.default_time_zone} />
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
      </div>

    </form>
    {after}
    {canEdit ? <SaveBar form="organisation-form" dirty={dirty} pending={pending} state={state} onDiscard={discard} /> : null}
    </div>
  );
}

/** Common pairs of words; picking one fills the two boxes under it, and "Your own word" goes to the first of them. */
function WordPresets({ label, presets, word, plural, names, form, disabled }: {
  label: string; presets: readonly { word: string; plural: string }[]; word: string; plural: string; names: [string, string]; form: React.RefObject<HTMLFormElement | null>; disabled: boolean;
}) {
  const box = (name: string) => form.current?.elements.namedItem(name) as HTMLInputElement | null | undefined;
  return (
    <select className="qd-select" disabled={disabled} aria-label={label} value={presetOf(word, plural, presets)}
      onChange={(e) => {
        const p = presets.find((x) => x.word === e.target.value);
        if (!p) { box(names[0])?.select(); return; }
        for (const [name, val] of [[names[0], p.word], [names[1], p.plural]] as const) {
          const input = box(name);
          if (!input) continue;
          input.value = val;
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }}>
      {presets.map((p) => <option key={p.word} value={p.word}>{p.word}</option>)}
      <option value="custom">Your own word</option>
    </select>
  );
}

function Example({ children }: { children: React.ReactNode }) {
  return (
    <div className="col-span-2 flex flex-wrap items-center gap-1.5 text-small text-ink-3">
      <span className="mr-1">Example</span>{children}
    </div>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex h-7 items-center rounded-full border border-line bg-surface px-3 text-small text-ink">{children}</span>;
}
