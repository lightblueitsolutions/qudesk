/**
 * The few fixed TV phrases in each visitor language (ux-spec 10.9: "Now calling" in each
 * visitor language, separated by " · "). Malayalam text awaits the native speaker's review
 * listed for the owner (instructions §7).
 */
export const NOW_CALLING: Record<string, string> = {
  en: "Now calling",
  ml: "ഇപ്പോൾ വിളിക്കുന്നു",
};

export const nowCallingLine = (languages: string[]) =>
  (languages.length ? languages : ["en"]).map((l) => NOW_CALLING[l] ?? NOW_CALLING.en).join(" · ");
