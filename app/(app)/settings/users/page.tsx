import { SessionsSection } from "@/components/settings/sessions-section";
import { UsersSection } from "@/components/settings/users-section";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";

export const generateMetadata = settingsMetadata;
export default settingsPage("users", ({ ctx, q, uuid, page }) => q("view") === "sessions" && ctx.user.isSuperAdmin
  ? <SessionsSection ctx={ctx} userId={uuid("user")} />
  : <UsersSection ctx={ctx} page={page} q={q("q", 60)} role={q("role")} status={q("status", 20)} at={q("at")} twoFactor={q("two_factor", 10)} />);
