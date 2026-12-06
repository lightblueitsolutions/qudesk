/**
 * The few fixed TV phrases in each visitor language (ux-spec 10.9: "Now calling" in each
 * visitor language, separated by " · "). The TV shows them in the display's languages, the
 * same list it speaks in (D-0116). Malayalam text awaits the native speaker's review listed
 * for the owner (instructions §7).
 */
export const TV_PHRASES = {
  now_calling: { en: "Now calling", ml: "ഇപ്പോൾ വിളിക്കുന്നു" },
  next: { en: "Next", ml: "അടുത്തത്" },
  recall: { en: "Recall", ml: "വീണ്ടും വിളി" },
  reconnecting: { en: "Reconnecting…", ml: "വീണ്ടും ബന്ധിപ്പിക്കുന്നു…" },
  tap_for_sound: { en: "Tap once to turn on sound", ml: "ശബ്ദം ഓണാക്കാൻ ഒരിക്കൽ ടാപ്പ് ചെയ്യുക" },
} satisfies Record<string, Record<string, string> & { en: string }>;

export type TvPhrase = keyof typeof TV_PHRASES;

/** One phrase in each language, English first when on, joined by " · "; unknown languages fall back to English once. */
export function tvLine(key: TvPhrase, languages: string[]): string {
  const table: Record<string, string> = TV_PHRASES[key];
  const out: string[] = [];
  for (const l of languages.length ? languages : ["en"]) {
    const text = table[l] ?? table.en!;
    if (!out.includes(text)) out.push(text);
  }
  return out.join(" · ");
}

/** Kept for callers of the first version. */
export const NOW_CALLING: Record<string, string> = TV_PHRASES.now_calling;
export const nowCallingLine = (languages: string[]) => tvLine("now_calling", languages);
