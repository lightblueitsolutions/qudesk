/**
 * States and regions (LBIT v4.1 §12.5; D-0145): ISO 3166-2 lists for the countries QuDesk's
 * tenants use so far, and the postal-code label and pattern per country. A country without
 * a list here takes the state as free text, as v4.1 allows.
 */
export interface Subdivision { code: string; name: string }

const IN: Subdivision[] = [
  ["IN-AN", "Andaman and Nicobar Islands"], ["IN-AP", "Andhra Pradesh"], ["IN-AR", "Arunachal Pradesh"], ["IN-AS", "Assam"],
  ["IN-BR", "Bihar"], ["IN-CH", "Chandigarh"], ["IN-CG", "Chhattisgarh"], ["IN-DH", "Dadra and Nagar Haveli and Daman and Diu"],
  ["IN-DL", "Delhi"], ["IN-GA", "Goa"], ["IN-GJ", "Gujarat"], ["IN-HR", "Haryana"], ["IN-HP", "Himachal Pradesh"],
  ["IN-JK", "Jammu and Kashmir"], ["IN-JH", "Jharkhand"], ["IN-KA", "Karnataka"], ["IN-KL", "Kerala"], ["IN-LA", "Ladakh"],
  ["IN-LD", "Lakshadweep"], ["IN-MP", "Madhya Pradesh"], ["IN-MH", "Maharashtra"], ["IN-MN", "Manipur"], ["IN-ML", "Meghalaya"],
  ["IN-MZ", "Mizoram"], ["IN-NL", "Nagaland"], ["IN-OD", "Odisha"], ["IN-PY", "Puducherry"], ["IN-PB", "Punjab"],
  ["IN-RJ", "Rajasthan"], ["IN-SK", "Sikkim"], ["IN-TN", "Tamil Nadu"], ["IN-TS", "Telangana"], ["IN-TR", "Tripura"],
  ["IN-UP", "Uttar Pradesh"], ["IN-UK", "Uttarakhand"], ["IN-WB", "West Bengal"],
].map(([code, name]) => ({ code: code!, name: name! }));

const AE: Subdivision[] = [
  ["AE-AZ", "Abu Dhabi"], ["AE-AJ", "Ajman"], ["AE-DU", "Dubai"], ["AE-FU", "Fujairah"], ["AE-RK", "Ras al-Khaimah"],
  ["AE-SH", "Sharjah"], ["AE-UQ", "Umm al-Quwain"],
].map(([code, name]) => ({ code: code!, name: name! }));

const LISTS: Record<string, Subdivision[]> = { IN, AE };

export function subdivisions(country: string | null | undefined): Subdivision[] | null {
  return country ? LISTS[country] ?? null : null;
}

export function subdivisionName(code: string | null | undefined): string {
  if (!code) return "";
  const list = LISTS[code.slice(0, 2)];
  return list?.find((s) => s.code === code)?.name ?? code;
}

/** A region value is valid for the country: a listed code where there is a list, else any short text. */
export function regionOk(country: string, region: string): boolean {
  const list = LISTS[country];
  return list ? list.some((s) => s.code === region) : region.length <= 100;
}

interface PostalRule { label: string; pattern: RegExp | null; required: boolean }

const POSTAL: Record<string, PostalRule> = {
  IN: { label: "PIN code", pattern: /^[1-9][0-9]{5}$/, required: true },
  US: { label: "ZIP code", pattern: /^[0-9]{5}(-[0-9]{4})?$/, required: true },
  GB: { label: "Postcode", pattern: /^[A-Z]{1,2}[0-9][A-Z0-9]? ?[0-9][A-Z]{2}$/i, required: true },
  AE: { label: "Postal code", pattern: null, required: false },
  QA: { label: "Postal code", pattern: null, required: false },
  HK: { label: "Postal code", pattern: null, required: false },
};

export function postalRule(country: string | null | undefined): PostalRule {
  return (country && POSTAL[country]) || { label: "Postal code", pattern: null, required: true };
}
