import { SubscriptionSection } from "@/components/settings/subscription-section";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("subscription", ({ ctx }) => <SubscriptionSection ctx={ctx} />);
