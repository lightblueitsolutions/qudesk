/**
 * Currencies (LBIT v5.0 §2.4; D-0152): ISO 4217 codes with names from `Intl.DisplayNames`, and
 * the usual currency of a country so choosing a country pre-selects it. Display-only in QuDesk:
 * no amounts are stored.
 */
export interface Currency { code: string; name: string }

const BY_COUNTRY: Record<string, string> = {
  IN: "INR", AE: "AED", SA: "SAR", QA: "QAR", OM: "OMR", KW: "KWD", BH: "BHD", US: "USD", GB: "GBP", CA: "CAD", AU: "AUD",
  NZ: "NZD", SG: "SGD", MY: "MYR", LK: "LKR", NP: "NPR", BD: "BDT", PK: "PKR", MV: "MVR", JP: "JPY", CN: "CNY", HK: "HKD",
  ID: "IDR", PH: "PHP", TH: "THB", VN: "VND", KR: "KRW", ZA: "ZAR", NG: "NGN", KE: "KES", EG: "EGP", CH: "CHF", SE: "SEK",
  NO: "NOK", DK: "DKK", PL: "PLN", TR: "TRY", BR: "BRL", MX: "MXN",
  AT: "EUR", BE: "EUR", CY: "EUR", DE: "EUR", EE: "EUR", ES: "EUR", FI: "EUR", FR: "EUR", GR: "EUR", HR: "EUR", IE: "EUR",
  IT: "EUR", LT: "EUR", LU: "EUR", LV: "EUR", MT: "EUR", NL: "EUR", PT: "EUR", SI: "EUR", SK: "EUR",
};

/** The country's usual currency, or null when it is not in the list. */
export function currencyFor(country: string | null | undefined): string | null {
  return country ? BY_COUNTRY[country] ?? null : null;
}

const FALLBACK = [...new Set(Object.values(BY_COUNTRY))];

/** Every ISO 4217 currency the runtime knows, named, sorted by name. `keep` stays in the list even if unknown. */
export function currencies(keep?: string | null): Currency[] {
  let codes: string[];
  try { codes = Intl.supportedValuesOf("currency"); } catch { codes = FALLBACK; }
  if (keep && !codes.includes(keep)) codes = [...codes, keep];
  const names = new Intl.DisplayNames(["en"], { type: "currency" });
  return codes.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name));
}

export const isCurrencyCode = (c: string) => /^[A-Z]{3}$/.test(c);
