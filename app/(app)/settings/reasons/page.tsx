import { ReasonsSection } from "@/components/settings/reasons-section";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("reasons", ({ ctx, q }) => <ReasonsSection ctx={ctx} q={q("q", 60)} show={q("show", 10)} />);
