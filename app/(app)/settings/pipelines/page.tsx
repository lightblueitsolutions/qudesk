import { PipelinesSection } from "@/components/settings/setup-sections";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("pipelines", ({ ctx }) => <PipelinesSection ctx={ctx} />);
