import { HolidaysSection } from "@/components/settings/holidays-section";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("holidays", ({ ctx, q }) => <HolidaysSection ctx={ctx} q={q("q", 60)} show={q("show", 10)} />);
