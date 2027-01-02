"use client";

import { useSyncExternalStore } from "react";
import { countries, countryName } from "@/lib/regions/countries";
import { currencies } from "@/lib/regions/currencies";
import { zoneOptions } from "@/lib/time/zones";

const never = () => () => undefined;

/**
 * The options of a country, currency or time zone select. The names and the length of these lists come from the machine that
 * draws them, so the server's list and the browser's never match (D-0472): the server sends the chosen one only, and the
 * browser adds the rest of its own list as soon as the page wakes up.
 */
function LongOptions({ value, name, all }: { value: string; name: string; all: () => { value: string; name: string }[] }) {
  const awake = useSyncExternalStore(never, () => true, () => false);
  if (!awake) return value ? <option key={value} value={value} suppressHydrationWarning>{name}</option> : null;
  return all().map((o) => <option key={o.value} value={o.value}>{o.name}</option>);
}

export const CountryOptions = ({ value }: { value: string }) =>
  <LongOptions value={value} name={countryName(value)} all={() => countries().map((c) => ({ value: c.code, name: c.name }))} />;
export const CurrencyOptions = ({ value }: { value: string }) =>
  <LongOptions value={value} name={value} all={() => currencies(value).map((c) => ({ value: c.code, name: `${c.code} · ${c.name}` }))} />;
export const ZoneOptions = ({ value }: { value: string }) =>
  <LongOptions value={value} name={value} all={() => zoneOptions(value).map((z) => ({ value: z, name: z }))} />;
