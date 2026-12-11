import { Lock } from "lucide-react";
import type { ShellContext } from "@/lib/context/types";
import { createT } from "@/lib/labels/format";
import { getOrganisation, listLocations } from "@/lib/server/queries";
import { logoUrl } from "@/lib/tv/brand";
import { CopyButton } from "./copy-button";
import { SettingsCard, SettingsPage } from "./layout";
import { LocationLogo } from "./location-logo";
import { OrganisationForm } from "./organisation-form";

/** Groups the 10-digit ID for reading aloud: 4820 1937 56. */
const spaced = (id: string) => id.replace(/(\d{4})(\d{4})(\d+)/, "$1 $2 $3");

/**
 * Settings, {Organisation} details (revamp D-0130): who the tenant is. A header with the logo,
 * the name and the platform's 10-digit ID, which is locked and can only be copied; then the
 * editable details, saved with one bar.
 */
export async function OrganisationSection({ ctx }: { ctx: ShellContext }) {
  const t = createT(ctx.labels);
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const [org, locations] = await Promise.all([getOrganisation(), listLocations()]);
  if (!org) return null;
  const canEdit = can("organisation.manage");
  const logo = logoUrl(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", org.logo_path);
  const initials = org.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

  return (
    <SettingsPage title={t("{Organisation} details")} description={t("Who you are: your name, logo, colour, what you call a {location} and the regional defaults.")} scope="Every change is audited">
      <section className="flex flex-wrap items-center gap-4 rounded-panel border border-line bg-surface p-4">
        <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-panel border border-line bg-sunken">
          {logo
            // eslint-disable-next-line @next/next/no-img-element -- public logo from Storage, shown as uploaded
            ? <img src={logo} alt="" className="max-h-full max-w-full object-contain p-1" />
            : <span className="text-h2 font-semibold text-white size-full flex items-center justify-center" style={{ background: org.theme_colour ?? "var(--color-brand)" }}>{initials}</span>}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-h2 font-semibold text-ink">{org.name}</p>
          <p className="text-small text-ink-3">{locations.length} {t.word("location", locations.length !== 1).toLowerCase()} · {org.default_time_zone}</p>
        </div>
        <div className="flex items-center gap-1 rounded-control border border-line bg-sunken py-1 pl-3 pr-1" title="Assigned by the platform. It never changes.">
          <Lock size={14} aria-hidden className="text-ink-4" />
          <span className="text-caption text-ink-3">{t("{Organisation} ID")}</span>
          <span className="figures ml-1 text-table font-semibold text-ink-2" data-testid="org-number">{spaced(org.org_number)}</span>
          <CopyButton value={org.org_number} label={t("Copy the {organisation} ID")} />
        </div>
      </section>

      <OrganisationForm labels={ctx.labels} org={org} hasLocations={locations.length > 0} canEdit={canEdit} />

      <SettingsCard title="Logo" description={t("Optional. Can print at the top of {token_plural} at any {location}; each {location} can also have its own.")}>
        <LocationLogo locationId={null} url={logo} canEdit={canEdit}
          hint="PNG, JPEG or WebP up to 500 KB. A simple dark logo on white prints best on thermal paper." savedText="Saved." removedText="Removed." />
      </SettingsCard>
    </SettingsPage>
  );
}
