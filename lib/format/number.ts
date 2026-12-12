/**
 * v6.1 §2.4 (D-0206): counts are shown in the number style of the {organisation}'s country
 * (India groups as 1,00,000; most others as 100,000). Display only: QuDesk stores no money,
 * and exports keep plain numbers so spreadsheets read them.
 */
export function numberLocale(country: string): string {
  const c = (country || "IN").toUpperCase();
  return c === "IN" ? "en-IN" : `en-${c}`;
}

export function formatCount(n: number, locale = "en-IN"): string {
  try {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Math.round(n));
  } catch {
    return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(n));
  }
}
