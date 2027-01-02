import { LetterheadSection } from "@/components/settings/letterhead-section";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("letterhead", ({ ctx, q }) => <LetterheadSection ctx={ctx} of={q("of")} q={q("q", 60)} show={q("show", 10)} />);
