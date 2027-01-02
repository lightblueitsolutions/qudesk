import { BookingLinksSection } from "@/components/settings/setup-sections";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("booking-links", ({ ctx }) => <BookingLinksSection ctx={ctx} />);
