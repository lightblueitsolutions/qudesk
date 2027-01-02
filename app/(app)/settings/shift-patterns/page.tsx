import { ShiftPatternsSection } from "@/components/settings/shifts-section";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("shift-patterns", ({ ctx }) => <ShiftPatternsSection ctx={ctx} />);
