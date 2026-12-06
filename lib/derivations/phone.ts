/**
 * Mobile numbers at the desk (D-0013, D-0117): the country code is fixed and shown
 * apart from the number; the desk types only the national number. The stored form
 * stays E.164 (`+` country code + national number).
 */

/** National mobile number lengths for the codes a tenant is likely to use. Others accept 6 to 14 digits. */
const NATIONAL_LENGTH: Record<string, readonly [number, number]> = {
  "+91": [10, 10], // India
  "+971": [9, 9], "+966": [9, 9], "+974": [8, 8], "+968": [8, 8], "+973": [8, 8], "+965": [8, 8],
  "+1": [10, 10], "+44": [10, 10], "+61": [9, 9], "+65": [8, 8], "+60": [9, 10],
  "+94": [9, 9], "+880": [10, 10], "+977": [10, 10], "+92": [10, 10],
};

export function nationalLength(countryCode: string): readonly [number, number] {
  return NATIONAL_LENGTH[countryCode] ?? [6, 14];
}

/**
 * The national digits from what was typed or pasted: drops spaces and symbols, a
 * pasted country code (`+91 98…`, `0091…`, or `91…` when that makes the number too
 * long), and a leading trunk 0.
 */
export function nationalDigits(input: string, countryCode: string): string {
  const cc = countryCode.replace(/\D/g, "");
  const [, max] = nationalLength(countryCode);
  const plus = input.trim().startsWith("+");
  let d = input.replace(/\D/g, "");
  if (d.startsWith("00" + cc)) d = d.slice(2 + cc.length);
  else if (plus && d.startsWith(cc)) d = d.slice(cc.length);
  else if (cc && d.startsWith(cc) && d.length > max && d.length - cc.length <= max) d = d.slice(cc.length);
  if (d.startsWith("0")) d = d.replace(/^0+/, "");
  return d.slice(0, max);
}

/** True when the national number has a full length for its country (ready to look up). */
export function isCompleteNational(national: string, countryCode: string): boolean {
  const [min, max] = nationalLength(countryCode);
  return /^[1-9][0-9]*$/.test(national) && national.length >= min && national.length <= max;
}

/** The E.164 form, or null when the number is not complete. */
export function toE164(national: string, countryCode: string): string | null {
  if (!isCompleteNational(national, countryCode)) return null;
  const e = `${countryCode}${national}`;
  return /^\+[1-9][0-9]{6,14}$/.test(e) ? e : null;
}
