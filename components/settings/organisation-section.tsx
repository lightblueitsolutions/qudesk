import { Lock } from "lucide-react";
import type { ShellContext } from "@/lib/context/types";
import { createT } from "@/lib/labels/format";
import { getOrganisation } from "@/lib/admin/data";
import { logoUrl } from "@/lib/tv/brand";
import { CopyButton } from "./copy-button";
import { SettingsCard, SettingsPage } from "./layout";
import { LocationLogo } from "./location-logo";
import { ActionButton } from "@/components/ui/action-button";
import { phoneText } from "@/lib/print/phone-text";
import { rpc } from "@/lib/server/rpc";
import { setupStepsAction } from "@/lib/setup/wizard-actions";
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
  const [org, admins] = await Promise.all([getOrganisation(), rpc<{ people: { name: string; email: string; phone: string | null }[]; locations: number }>("organisation_super_admins")]);
  if (!org) return null;
  const count = admins.ok ? admins.data.locations : ctx.locations.length;
  const canEdit = can("organisation.manage");
  const logo = logoUrl(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", org.logo_path);
  const initials = org.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

  return (
    <SettingsPage title={t("{Organisation} details")} description={t("Who you are: your name, logo, colour, what you call a {location} and the regional defaults.")} scope="Every change is audited">
      <section className="flex flex-wrap items-center gap-4 rounded-panel border border-line bg-surface shadow-card p-4">
        <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-panel border border-line bg-sunken">
          {logo
            // eslint-disable-next-line @next/next/no-img-element -- public logo from Storage, shown as uploaded
            ? <img src={logo} alt="" className="max-h-full max-w-full object-contain p-1" />
            : <span className="text-h2 font-semibold text-white size-full flex items-center justify-center" style={{ background: org.theme_colour ?? "var(--color-brand)" }}>{initials}</span>}
        </div>
        <div className="min-w-40 flex-1">
          <p className="truncate text-h2 font-semibold text-ink">{org.name}</p>
          <p className="text-small text-ink-3">{count} {t.word("location", count !== 1).toLowerCase()} · {org.default_time_zone}</p>
        </div>
        <div className="flex items-center gap-1 rounded-control border border-line bg-sunken py-1 pl-3 pr-1" title="Assigned by the platform. It never changes.">
          <Lock size={14} aria-hidden className="text-ink-4" />
          <span className="text-caption text-ink-3">{t("{Organisation} ID")}</span>
          <span className="figures ml-1 whitespace-nowrap text-table font-semibold text-ink-2" data-testid="org-number">{spaced(org.org_number)}</span>
          <CopyButton value={org.org_number} label={t("Copy the {organisation} ID")} />
        </div>
      </section>

      <OrganisationForm labels={ctx.labels} org={org} canEdit={canEdit}
        logo={<SettingsCard title="Logo" description={t("Optional. Prints at the top of {token_plural} and shows on TVs. A {location} can have its own instead.")}>
        <LocationLogo locationId={null} url={logo} canEdit={canEdit}
          hint="PNG, JPEG or WebP up to 500 KB. A simple dark logo on white prints best on thermal paper." savedText="Saved." removedText="Removed." />
      </SettingsCard>}
        after={<div className="grid items-start gap-4 mid:grid-cols-2">
      <SettingsCard title="Super Admin" description={t("From their own {user} record. To change who it is, open {User_plural} and hand the role over.")}>
        {admins.ok ? (
          <ul className="flex flex-col gap-3 text-table" data-testid="super-admins">
            {admins.data.people.map((a) => (
              <li key={a.email} className="flex flex-wrap gap-x-4 gap-y-1">
                <span className="font-semibold text-ink">{a.name}</span>
                <a href={`mailto:${a.email}`} className="text-brand-text underline">{a.email}</a>
                {a.phone ? <a href={`tel:${a.phone}`} className="figures text-brand-text underline">{phoneText(a.phone)}</a> : <span className="text-ink-3">No phone number yet</span>}
              </li>
            ))}
          </ul>
        ) : <p className="text-table text-bad">This list could not be read.</p>}
      </SettingsCard>

      {ctx.user.isSuperAdmin ? (
        <SettingsCard title="Set-up steps" description="Off. The steps every new Super Admin sees first: your details, support desk and first address. Switched on, they open at once and stay until finished or switched off."
          actions={<ActionButton action={setupStepsAction} fields={{ on: "1" }} busy="Opening…" testId="setup-on">Switch on</ActionButton>}>
          <p className="text-small text-ink-3">Everything in them can also be changed on this page.</p>
        </SettingsCard>
      ) : null}
        </div>} />
    </SettingsPage>
  );
}
