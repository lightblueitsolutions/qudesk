import { AiAssistantSection } from "@/components/settings/ai-assistant-section";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";
import { filtersFrom } from "@/lib/ai/data";

export const generateMetadata = settingsMetadata;
export default settingsPage("ai-assistant", ({ ctx, sp }) => <AiAssistantSection ctx={ctx} filters={filtersFrom(sp)} />);
