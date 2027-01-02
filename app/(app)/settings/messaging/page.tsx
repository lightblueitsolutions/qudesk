import { MessagingSection } from "@/components/settings/messaging-section";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("messaging", ({ ctx, q }) => <MessagingSection ctx={ctx} view={q("view", 20)} />);
