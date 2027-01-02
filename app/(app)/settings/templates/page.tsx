import { TemplatesSection } from "@/components/settings/templates-section";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("templates", ({ ctx, q }) => <TemplatesSection ctx={ctx} tab={q("tab")} />);
