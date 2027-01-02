import { DisplaysSection } from "@/components/settings/setup-sections";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("displays", ({ ctx }) => <DisplaysSection ctx={ctx} checkedAt={new Date().getTime()} />);
