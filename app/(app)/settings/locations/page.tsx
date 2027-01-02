import { LocationsSection } from "@/components/settings/locations-section";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("locations", ({ ctx, q }) => <LocationsSection ctx={ctx} id={q("id")} tab={q("tab", 20)} q={q("q", 60)} />);
