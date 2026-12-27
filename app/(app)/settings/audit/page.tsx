import { AuditSection } from "@/components/settings/audit-section";
import { SectionTabs } from "@/components/settings/layout";
import { PrivacySection } from "@/components/settings/privacy-section";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";
import { realDate } from "@/lib/time/days";

export const generateMetadata = settingsMetadata;

/** Audit Trail: the change log, and a Privacy requests tab for privacy.manage (v6 §8, D-0156). */
export default settingsPage("audit", ({ ctx, can, q, uuid, page }) => {
  const canLog = can("audit.view");
  const canPrivacy = can("privacy.manage");
  const tab = (q("tab") === "privacy" && canPrivacy) || !canLog ? "privacy" : "changes";
  const tabs = canLog && canPrivacy ? (
    <SectionTabs label="Audit Trail" active={tab} tabs={[
      { id: "changes", label: "Changes", href: "/settings/audit" },
      { id: "privacy", label: "Privacy requests", href: "/settings/audit?tab=privacy" },
    ]} />
  ) : null;
  return tab === "privacy" ? <PrivacySection ctx={ctx} page={page} tabs={tabs} /> : (
    <AuditSection
      ctx={ctx}
      page={page}
      tabs={tabs}
      filters={{
        from: realDate(q("from")), to: realDate(q("to")), action: q("action", 80) || undefined,
        resource_type: q("resource_type") || undefined, resource_id: q("resource_id", 80) || undefined,
        about_user: uuid("about_user"), actor_user_id: uuid("actor_user_id"), location_id: uuid("location_id"),
      }}
    />
  );
});
