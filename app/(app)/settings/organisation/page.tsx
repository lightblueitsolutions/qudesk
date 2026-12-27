import { OrganisationSection } from "@/components/settings/organisation-section";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("organisation", ({ ctx }) => <OrganisationSection ctx={ctx} />);
