import { isCountryCode } from "@/lib/regions/countries";
import { postalRule, regionOk, subdivisions } from "@/lib/regions/subdivisions";

/**
 * Server check for the shared address block (LBIT v4.1 §12.5; D-0145). Returns the fields to
 * save, or the error code to show. `required` is false only where an address is optional.
 */
export interface AddressFieldsOut {
  address_line1: string; address_line2: string; address_line3: string; city: string; region: string; postal_code: string; address_country: string;
}

export function parseAddress(get: (k: string) => string, required: boolean): { ok: true; value: AddressFieldsOut } | { ok: false; code: string } {
  const v: AddressFieldsOut = {
    address_line1: get("address_line1").slice(0, 200), address_line2: get("address_line2").slice(0, 200), address_line3: get("address_line3").slice(0, 200),
    city: get("city").slice(0, 100), region: get("region").slice(0, 100), postal_code: get("postal_code").toUpperCase().slice(0, 20),
    address_country: get("address_country").toUpperCase(),
  };
  if (!isCountryCode(v.address_country)) return { ok: false, code: "invalid_country" };
  const postal = postalRule(v.address_country);
  if (required) {
    if (!v.address_line1 || !v.city) return { ok: false, code: "address_required" };
    if (subdivisions(v.address_country) && !v.region) return { ok: false, code: "address_required" };
    if (postal.required && !v.postal_code) return { ok: false, code: "address_required" };
  }
  if (v.region && !regionOk(v.address_country, v.region)) return { ok: false, code: "invalid_region" };
  if (v.postal_code && postal.pattern && !postal.pattern.test(v.postal_code)) return { ok: false, code: "invalid_postal_code" };
  return { ok: true, value: v };
}
