"use client";

import { useActionState, useEffect, useId, useRef, useState, useTransition } from "react";
import { saveLocationAction, type ActionState } from "@/lib/admin/actions";
import { Field, TextInput } from "@/components/ui/field";
import { PhoneInput } from "@/components/ui/phone-input";
import { AddressFields } from "@/components/ui/address-fields";
import { CountryOptions, CurrencyOptions, ZoneOptions } from "@/components/ui/long-options";
import { countryName } from "@/lib/regions/countries";
import { currencyFor } from "@/lib/regions/currencies";
import { createT, type Labels } from "@/lib/labels/format";
import { DATE_FORMATS } from "@/lib/time/zones";
import { numbered, orLineLostAdding } from "@/lib/ui/submit";
import { SaveBar, useDirty } from "./save-bar";

export interface LocationValues {
  id?: string; location_code?: string; name?: string; day_start_hour?: number; token_start?: number;
  address_line1?: string | null; address_line2?: string | null; city?: string | null; region?: string | null; postal_code?: string | null;
  address_country?: string; country?: string | null; country_code?: string | null; time_zone?: string | null; time_format?: string | null; date_format?: string | null; currency?: string | null;
  phone?: string | null; local_name?: string | null; short_name?: string | null;
  email?: string | null; head_user_id?: string | null; address_line3?: string | null;
}

/** The organisation's regional defaults, shown as what an inheriting field resolves to (v4.1 §3.4). */
export interface OrgRegional {
  default_country: string; default_country_code: string; default_time_zone: string; default_time_format: string; default_date_format: string;
  default_region?: string | null; default_currency: string;
}

const SHORT = 15;
const shortOf = (name: string) => name.trim().slice(0, SHORT).trim();

/** Which tab of the {location} page the form is on; "all" for the Add sheet. */
export type LocationPart = "details" | "address" | "regional" | "all";

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid grid-cols-1 gap-4 rounded-panel border border-line bg-surface shadow-card p-4 tablet:grid-cols-2">
      <legend className="qd-group-title">{title}</legend>
      {children}
    </fieldset>
  );
}

/**
 * A {location}'s details, address and regional overrides (LBIT D4: empty = inherit the
 * organisation's value). On the {location} page each tab shows one part; the save action only
 * changes the fields it receives. Fields the user may not change are disabled.
 */
export function LocationForm({ loc, canDetails, canRegional, idLabel, onSaved, labels, countryCode, part = "all", org, users, logo, after }: {
  labels: Labels; countryCode?: string; part?: LocationPart; org: OrgRegional; users: { id: string; full_name: string }[];
  loc: LocationValues; canDetails: boolean; canRegional: boolean; idLabel: string; onSaved?: () => void;
  logo?: React.ReactNode; /** What stands between the form and its bar. */ after?: React.ReactNode;
}) {
  const [state, action, saving] = useActionState(orLineLostAdding(saveLocationAction), {} as ActionState);
  const [submitting, startSubmit] = useTransition();
  const pending = saving || submitting;
  const [cid, setCid] = useState(() => crypto.randomUUID());
  const [numberOf] = useState(numbered);
  const ref = useRef<HTMLFormElement>(null);
  const formId = useId();
  const { dirty, discard } = useDirty(ref, state);
  useEffect(() => { if (state.ok) onSaved?.(); }, [state, onSaved]);
  // Until somebody types one, the short name follows the name (v8.1 §3.3).
  const [short, setShort] = useState(loc.short_name || shortOf(loc.name ?? ""));
  const [typed, setTyped] = useState(!!loc.short_name);
  const t = createT(labels);
  const d = !canDetails;
  const [resetKey, setResetKey] = useState(0);
  const r = !canRegional;
  const show = (p: LocationPart) => part === "all" || part === p;
  const canSave = (show("details") || show("address")) ? canDetails || (show("regional") && canRegional) : canRegional;

  return (
    // Submitted by hand so a refused save keeps what was typed (a form action resets every field).
    <div className="qd-form">
    <form id={formId} ref={ref} onReset={() => { setResetKey((k) => k + 1); setShort(loc.short_name || shortOf(loc.name ?? "")); setTyped(!!loc.short_name); }} className="flex min-w-0 flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const number = numberOf(f);
        startSubmit(() => { action(f); setCid(number); });
      }}>
      <input type="hidden" name="cid" value={cid} />
      {loc.id ? <input type="hidden" name="id" value={loc.id} /> : null}

      {show("details") ? (
        <>
          <Group title="Names">
            <Field label="Name" help="The full name, in English.">
              <TextInput name="name" defaultValue={loc.name} onChange={(e) => { if (!typed) setShort(shortOf(e.target.value)); }} required maxLength={120} disabled={d} />
            </Field>
            <Field label="Short name" help="1 to 15 characters. Used wherever space is tight: the top bar, menus, lists and page titles.">
              <TextInput name="short_name" value={short} onChange={(e) => { setShort(e.target.value); setTyped(true); }} required maxLength={SHORT} disabled={d} />
            </Field>
            {loc.id ? <Field label="Name in the local language" help={t("Optional. For example the Malayalam name. Can print on the {token} under the English name.")}>
              <TextInput name="local_name" defaultValue={loc.local_name ?? ""} maxLength={120} disabled={d} lang="ml" />
            </Field> : null}
            <Field label={idLabel} help={`1 to 15 capital letters, digits, hyphens or dots, for example 01 or MLP-01.${loc.id ? "" : " Left empty, the next free number is used."}`}>
              <TextInput name="location_code" defaultValue={loc.location_code} disabled={d} className="figures uppercase" maxLength={15} pattern="[A-Za-z0-9.\-]{1,15}" />
            </Field>
          </Group>
          <Group title={t("Reach this {location}")}>
            <Field label="Phone number" help={t("Printed on {token_plural} and slips, so {person_plural} can call this {location}.")}>
              <PhoneInput key={`p${resetKey}`} defaultValue={loc.phone} defaultCode={loc.country_code ?? countryCode ?? org.default_country_code} required disabled={d} />
            </Field>
            <Field label="Email">
              <TextInput name="email" type="email" defaultValue={loc.email ?? ""} required maxLength={254} disabled={d} />
            </Field>
            <Field label={t("{Location_head}")} help={t("A {user} of your {organisation}. Can stay empty until they have an account.")}>
              <select name="head_user_id" defaultValue={loc.head_user_id ?? ""} className="qd-select" disabled={d}>
                <option value="">Not set</option>
                {users.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
              </select>
            </Field>
          </Group>
          <Group title={t("The {location}'s day")}>
            <Field label="Day starts at (hour, 0 to 12)" help={t("{Visit_plural} before this hour count towards the previous day.")}>
              <TextInput name="day_start_hour" type="number" min={0} max={12} defaultValue={loc.day_start_hour ?? 4} disabled={d} />
            </Field>
            <Field label={t("First {token} number each day")}>
              <TextInput name="token_start" type="number" min={1} max={9999} defaultValue={loc.token_start ?? 1} disabled={d} />
            </Field>
          </Group>
          {logo}
        </>
      ) : null}

      {show("address") ? (
        <Group title="Address">
          <AddressFields key={`a${resetKey}`} value={loc} defaultCountry={loc.address_country ?? org.default_country} defaultRegion={org.default_region} disabled={d} />
          {part !== "all" ? <p className="text-caption text-ink-3 tablet:col-span-2">{t("Choose which of these lines print at the top of each {token} on the Printing tab.")}</p> : null}
        </Group>
      ) : null}

      {show("regional") ? <RegionalPart key={`r${resetKey}`} loc={loc} org={org} disabled={r} t={t} /> : null}

    </form>
    {after}
    {canSave ? <SaveBar form={formId} dirty={dirty} pending={pending} state={state} onDiscard={discard} saveLabel={loc.id ? "Save changes" : t("Add {location}")} /> : null}
    </div>
  );
}

const REGIONAL = ["country", "country_code", "time_zone", "time_format", "date_format", "currency"] as const;
type RegionalKey = (typeof REGIONAL)[number];

/**
 * "This {location} uses a different format" (LBIT v4.1 §3.4): off, every regional value is
 * the organisation's. On, each field starts at the organisation's value; a field left at that
 * value is saved as "inherit", so later organisation changes still reach this {location}.
 */
function RegionalPart({ loc, org, disabled, t }: { loc: LocationValues; org: OrgRegional; disabled: boolean; t: ReturnType<typeof createT> }) {
  const orgOf = (k: RegionalKey) => org[`default_${k}`];
  const [own, setOwn] = useState(REGIONAL.some((k) => !!loc[k]));
  const [vals, setVals] = useState(() => Object.fromEntries(REGIONAL.map((k) => [k, loc[k] || orgOf(k)])) as Record<RegionalKey, string>);
  const set = (k: RegionalKey, v: string) => setVals((x) => ({ ...x, [k]: v }));
  const inherited = (k: RegionalKey) => vals[k] === orgOf(k);
  const note = (k: RegionalKey) => inherited(k)
    ? <span suppressHydrationWarning>{t("Inherited from {organisation}")} ({k === "country" ? countryName(orgOf(k)) : orgOf(k)})</span>
    : <button type="button" className="text-caption font-semibold text-brand-text underline-offset-2 hover:underline" onClick={() => set(k, orgOf(k))} disabled={disabled}>{t("Reset to {organisation} default")}</button>;
  return (
    <fieldset className="flex flex-col gap-4 rounded-panel border border-line bg-surface shadow-card p-4" disabled={disabled}>
      <legend className="qd-group-title">Regional</legend>
      <input type="hidden" name="own_format" value={own ? "on" : "off"} />
      <label className="flex items-start gap-3">
        <input type="checkbox" className="qd-check mt-0.5" checked={own} onChange={(e) => setOwn(e.target.checked)} />
        <span>
          <span className="font-semibold text-ink">{t("This {location} uses a different format")}</span>
          <span className="qd-help block">
            {own ? t("Change only what differs; a field left at the {organisation}'s value keeps following it.")
              : t("Off: this {location} uses the {organisation}'s country ({country}, {code}), time zone, clock, date format and currency ({currency}).", { currency: org.default_currency, country: countryName(org.default_country), code: org.default_country_code })}
          </span>
        </span>
      </label>
      {own ? (
        <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2">
          <Field label="Country" help={note("country")}>
            <select name="country" value={vals.country} onChange={(e) => { set("country", e.target.value); const c = currencyFor(e.target.value); if (c) set("currency", c); }} className="qd-select">
              <CountryOptions value={vals.country} />
            </select>
          </Field>
          <Field label="Phone country code" help={note("country_code")}>
            <TextInput name="country_code" value={vals.country_code} onChange={(e) => set("country_code", e.target.value)} pattern="\+[1-9][0-9]{0,3}" className="figures" />
          </Field>
          <Field label="Time zone" help={note("time_zone")}>
            <select name="time_zone" value={vals.time_zone} onChange={(e) => set("time_zone", e.target.value)} className="qd-select">
              <ZoneOptions value={vals.time_zone} />
            </select>
          </Field>
          <Field label="Clock" help={note("time_format")}>
            <select name="time_format" value={vals.time_format} onChange={(e) => set("time_format", e.target.value)} className="qd-select">
              <option value="12h">12-hour (2:30 pm)</option>
              <option value="24h">24-hour (14:30)</option>
            </select>
          </Field>
          <Field label="Currency" help={note("currency")}>
            <select name="currency" value={vals.currency} onChange={(e) => set("currency", e.target.value)} className="qd-select">
              <CurrencyOptions value={vals.currency} />
            </select>
          </Field>
          <Field label="Date format" help={note("date_format")}>
            <select name="date_format" value={vals.date_format} onChange={(e) => set("date_format", e.target.value)} className="qd-select">
              {DATE_FORMATS.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </Field>
        </div>
      ) : null}
    </fieldset>
  );
}
