import { TagsSection } from "@/components/settings/setup-sections";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("tags", ({ ctx, q }) => <TagsSection ctx={ctx} q={q("q", 60)} show={q("show", 10)} />);
