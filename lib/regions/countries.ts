/**
 * Countries for phone and address fields (LBIT v4.1 §12.4, §12.5; D-0145): ISO 3166-1
 * alpha-2 code and the international dialling code. Names come from the browser's or the
 * server's `Intl.DisplayNames`, so the list holds no hand-typed country names.
 */
export interface Country { code: string; dial: string; name: string }

// ISO 3166-1 alpha-2 → E.164 country calling code.
const DIAL: Record<string, string> = {
  AD: "+376", AE: "+971", AF: "+93", AG: "+1", AI: "+1", AL: "+355", AM: "+374", AO: "+244", AR: "+54", AS: "+1",
  AT: "+43", AU: "+61", AW: "+297", AZ: "+994", BA: "+387", BB: "+1", BD: "+880", BE: "+32", BF: "+226", BG: "+359",
  BH: "+973", BI: "+257", BJ: "+229", BM: "+1", BN: "+673", BO: "+591", BR: "+55", BS: "+1", BT: "+975", BW: "+267",
  BY: "+375", BZ: "+501", CA: "+1", CD: "+243", CF: "+236", CG: "+242", CH: "+41", CI: "+225", CK: "+682", CL: "+56",
  CM: "+237", CN: "+86", CO: "+57", CR: "+506", CU: "+53", CV: "+238", CW: "+599", CY: "+357", CZ: "+420", DE: "+49",
  DJ: "+253", DK: "+45", DM: "+1", DO: "+1", DZ: "+213", EC: "+593", EE: "+372", EG: "+20", ER: "+291", ES: "+34",
  ET: "+251", FI: "+358", FJ: "+679", FM: "+691", FO: "+298", FR: "+33", GA: "+241", GB: "+44", GD: "+1", GE: "+995",
  GH: "+233", GI: "+350", GL: "+299", GM: "+220", GN: "+224", GQ: "+240", GR: "+30", GT: "+502", GU: "+1", GW: "+245",
  GY: "+592", HK: "+852", HN: "+504", HR: "+385", HT: "+509", HU: "+36", ID: "+62", IE: "+353", IL: "+972", IN: "+91",
  IQ: "+964", IR: "+98", IS: "+354", IT: "+39", JM: "+1", JO: "+962", JP: "+81", KE: "+254", KG: "+996", KH: "+855",
  KI: "+686", KM: "+269", KN: "+1", KP: "+850", KR: "+82", KW: "+965", KY: "+1", KZ: "+7", LA: "+856", LB: "+961",
  LC: "+1", LI: "+423", LK: "+94", LR: "+231", LS: "+266", LT: "+370", LU: "+352", LV: "+371", LY: "+218", MA: "+212",
  MC: "+377", MD: "+373", ME: "+382", MG: "+261", MH: "+692", MK: "+389", ML: "+223", MM: "+95", MN: "+976", MO: "+853",
  MP: "+1", MR: "+222", MS: "+1", MT: "+356", MU: "+230", MV: "+960", MW: "+265", MX: "+52", MY: "+60", MZ: "+258",
  NA: "+264", NC: "+687", NE: "+227", NG: "+234", NI: "+505", NL: "+31", NO: "+47", NP: "+977", NR: "+674", NZ: "+64",
  OM: "+968", PA: "+507", PE: "+51", PF: "+689", PG: "+675", PH: "+63", PK: "+92", PL: "+48", PR: "+1", PS: "+970",
  PT: "+351", PW: "+680", PY: "+595", QA: "+974", RE: "+262", RO: "+40", RS: "+381", RU: "+7", RW: "+250", SA: "+966",
  SB: "+677", SC: "+248", SD: "+249", SE: "+46", SG: "+65", SI: "+386", SK: "+421", SL: "+232", SM: "+378", SN: "+221",
  SO: "+252", SR: "+597", SS: "+211", ST: "+239", SV: "+503", SX: "+1", SY: "+963", SZ: "+268", TC: "+1", TD: "+235",
  TG: "+228", TH: "+66", TJ: "+992", TL: "+670", TM: "+993", TN: "+216", TO: "+676", TR: "+90", TT: "+1", TV: "+688",
  TW: "+886", TZ: "+255", UA: "+380", UG: "+256", US: "+1", UY: "+598", UZ: "+998", VA: "+39", VC: "+1", VE: "+58",
  VG: "+1", VI: "+1", VN: "+84", VU: "+678", WS: "+685", XK: "+383", YE: "+967", ZA: "+27", ZM: "+260", ZW: "+263",
};

/** The country a shared dialling code means when only the code is known (for showing a saved number). */
const MAIN_FOR_DIAL: Record<string, string> = { "+1": "US", "+7": "RU", "+39": "IT", "+44": "GB", "+262": "RE", "+599": "CW" };

let cache: Country[] | null = null;

export function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Every country, sorted by English name. */
export function countries(): Country[] {
  if (!cache) {
    cache = Object.entries(DIAL)
      .map(([code, dial]) => ({ code, dial, name: countryName(code) }))
      .sort((a, b) => a.name.localeCompare(b.name, "en"));
  }
  return cache;
}

export function isCountryCode(code: string): boolean {
  return Object.prototype.hasOwnProperty.call(DIAL, code);
}

export function dialFor(code: string | null | undefined): string | null {
  return code && isCountryCode(code) ? DIAL[code]! : null;
}

/** The country for a dialling code: the preferred country if it shares the code, else the main one. */
export function countryForDial(dial: string, prefer?: string | null): string | null {
  if (prefer && DIAL[prefer] === dial) return prefer;
  if (MAIN_FOR_DIAL[dial]) return MAIN_FOR_DIAL[dial]!;
  return Object.keys(DIAL).find((c) => DIAL[c] === dial) ?? null;
}

/** Splits an E.164 number into dialling code and national number, longest known code first. */
export function splitE164(e164: string | null | undefined, prefer?: string | null): { dial: string; national: string } | null {
  if (!e164 || !/^\+[1-9][0-9]{6,14}$/.test(e164)) return null;
  const preferDial = dialFor(prefer);
  if (preferDial && e164.startsWith(preferDial)) return { dial: preferDial, national: e164.slice(preferDial.length) };
  for (const n of [4, 3, 2]) {
    const dial = e164.slice(0, n);
    if (Object.values(DIAL).includes(dial)) return { dial, national: e164.slice(n) };
  }
  return null;
}
