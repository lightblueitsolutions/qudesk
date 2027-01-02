import { AuditSection } from "@/components/settings/audit-section";
import { SectionTabs } from "@/components/settings/layout";
import { PrivacySection } from "@/components/settings/privacy-section";
import { settingsMetadata, settingsPage } from "@/components/settings/screen-page";
import { auditFilters } from "@/lib/admin/audit-filters";

export const generateMetadata = settingsMetadata;

/** Audit Trail: the change log, and a Privacy requests tab for privacy.manage (v6 §8, D-0156). */
export default settingsPage("audit", ({ ctx, can, q, page }) => {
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
      canExport={can("audit.export")}
      filters={auditFilters((k) => q(k, 80))}
    />
  );
});
