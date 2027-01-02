import { HallsSection } from "@/components/settings/setup-sections";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("halls", ({ ctx }) => <HallsSection ctx={ctx} />);
