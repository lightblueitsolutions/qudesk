import { WordsSection } from "@/components/settings/words-section";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("words", ({ ctx, q }) => <WordsSection ctx={ctx} scope={q("scope") === "location" ? "location" : "organisation"} q={q("q")} />);
