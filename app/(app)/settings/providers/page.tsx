import { ProvidersSection } from "@/components/settings/setup-sections";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("providers", ({ ctx }) => <ProvidersSection ctx={ctx} />);
