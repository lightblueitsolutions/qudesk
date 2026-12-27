import { RolesSection } from "@/components/settings/roles-section";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("roles", ({ ctx, q, list }) => <RolesSection ctx={ctx} view={{
  role: q("role") || undefined, template: q("template") || undefined, from: q("from") || undefined, compare: list("compare"), diff: q("diff") === "1", remove: q("remove") === "1",
}} />);
