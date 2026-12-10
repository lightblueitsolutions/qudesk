"use client";

import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { countries } from "@/lib/regions/countries";
import { postalRule, subdivisions } from "@/lib/regions/subdivisions";
import { Field, TextInput } from "./field";

export interface AddressValue {
  address_line1?: string | null; address_line2?: string | null; address_line3?: string | null;
  city?: string | null; region?: string | null; postal_code?: string | null; address_country?: string | null;
}

/**
 * The shared address block (LBIT v4.1 §12.5; D-0145): line 1, line 2, line 3 behind "Add line",
 * city, state (a list of ISO 3166-2 codes where QuDesk has the country's list, else text),
 * postal code labelled for the country, and country. Changing the country clears the state.
 * Posts address_line1..3, city, region, postal_code and address_country.
 */
export function AddressFields({ value, defaultCountry, defaultRegion, disabled, required = true }: {
  value: AddressValue; defaultCountry: string; defaultRegion?: string | null; disabled?: boolean; required?: boolean;
}) {
  const [country, setCountry] = useState(value.address_country || defaultCountry);
  const [region, setRegion] = useState(value.region ?? (country === defaultCountry ? defaultRegion ?? "" : ""));
  const [line3, setLine3] = useState(!!value.address_line3);
  const all = useMemo(() => countries(), []);
  const states = subdivisions(country);
  const postal = postalRule(country);

  return (
    <>
      <Field label="Address line 1" help="Building and street.">
        <TextInput name="address_line1" defaultValue={value.address_line1 ?? ""} maxLength={200} disabled={disabled} required={required} />
      </Field>
      <Field label="Address line 2" help="Area or landmark. Optional.">
        <TextInput name="address_line2" defaultValue={value.address_line2 ?? ""} maxLength={200} disabled={disabled} />
      </Field>
      {line3 ? (
        <Field label="Address line 3" help="Optional.">
          <TextInput name="address_line3" defaultValue={value.address_line3 ?? ""} maxLength={200} disabled={disabled} />
        </Field>
      ) : (
        <div className="flex items-end">
          <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm gap-1" onClick={() => setLine3(true)} disabled={disabled}>
            <Plus size={14} aria-hidden />Add line
          </button>
        </div>
      )}
      <Field label="City">
        <TextInput name="city" defaultValue={value.city ?? ""} maxLength={100} disabled={disabled} required={required} />
      </Field>
      <Field label="State or region">
        {states ? (
          <select name="region" value={region} onChange={(e) => setRegion(e.target.value)} className="qd-select" disabled={disabled} required={required}>
            <option value="">Choose…</option>
            {states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
          </select>
        ) : (
          <TextInput name="region" value={region} onChange={(e) => setRegion(e.target.value)} maxLength={100} disabled={disabled} />
        )}
      </Field>
      <Field label={postal.label}>
        <TextInput name="postal_code" defaultValue={value.postal_code ?? ""} maxLength={20} disabled={disabled}
          required={required && postal.required} pattern={postal.pattern?.source.replace(/^\^|\$$/g, "")} className="figures" />
      </Field>
      <Field label="Country">
        <select name="address_country" value={country} className="qd-select" disabled={disabled}
          onChange={(e) => { setCountry(e.target.value); setRegion(""); }}>
          {all.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
        </select>
      </Field>
    </>
  );
}
