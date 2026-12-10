import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AuditSection } from "@/components/settings/audit-section";
import { LocationsSection } from "@/components/settings/locations-section";
import { OrganisationSection } from "@/components/settings/organisation-section";
import { RulesSection } from "@/components/settings/rules-section";
import { MessagingSection } from "@/components/settings/messaging-section";
import { PrivacySection } from "@/components/settings/privacy-section";
import { RolesSection } from "@/components/settings/roles-section";
import { BookingLinksSection, CountersSection, DisplaysSection, HallsSection, PipelinesSection, ProvidersSection, TagsSection } from "@/components/settings/setup-sections";
import { ShiftsSection } from "@/components/settings/shifts-section";
import { UsersSection } from "@/components/settings/users-section";
import { SettingsSubNav } from "@/components/settings/sub-nav";
import { WordsSection } from "@/components/settings/words-section";
import { PageFrame } from "@/components/shell/page-frame";
import { Forbidden } from "@/components/shell/forbidden";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { MOVED_SECTIONS, SETTINGS_GROUPS, canSee, settingsGroupTitle, settingsSections, type SettingsGroup } from "@/lib/nav/settings";
import { SubscriptionSection } from "@/components/settings/subscription-section";
import { placeSuffix } from "@/lib/context/types";

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getShellContext();
  return { title: `Settings${placeSuffix(ctx)}` };
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const uuid = (v: string) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v : undefined);

/** Settings (template E): sub-nav on the left, the section on the right. */
export default async function SettingsPage({ params, searchParams }: PageProps<"/settings/[section]">) {
  const { section } = await params;
  const sp = await searchParams;
  const ctx = await getShellContext();
  // Moved sections keep their old links (D-0109, D-0130); the old {location} page opens the current one.
  if (MOVED_SECTIONS[section]) {
    const to = MOVED_SECTIONS[section];
    redirect(to === "locations" && ctx.currentLocation ? `/settings/locations?id=${ctx.currentLocation.id}` : `/settings/${to}`);
  }
  const t = createT(ctx.labels);
  const can = (p: string) => ctx.user.isSuperAdmin || ctx.permissions.has(p);
  const all = settingsSections(t);
  const visible = all.filter((s) => canSee(s, can));
  const current = all.find((s) => s.id === section);
  if (!current) notFound();
  const page = Math.max(1, Number(one(sp.page)) || 1);

  let body: React.ReactNode;
  if (!canSee(current, can)) body = <Forbidden ctx={ctx} />;
  else if (section === "organisation") body = <OrganisationSection ctx={ctx} />;
  else if (section === "locations") body = <LocationsSection ctx={ctx} id={one(sp.id).slice(0, 40)} tab={one(sp.tab).slice(0, 20)} q={one(sp.q).slice(0, 60)} />;
  else if (section === "rules") body = <RulesSection ctx={ctx} scope={one(sp.scope) === "organisation" || !ctx.currentLocation ? "organisation" : "location"} />;
  else if (section === "users") body = <UsersSection ctx={ctx} page={page} q={one(sp.q).slice(0, 60)} role={one(sp.role).slice(0, 40)} status={one(sp.status).slice(0, 20)} at={one(sp.at).slice(0, 40)} />;
  else if (section === "roles") {
    const list = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => x.slice(0, 40));
    body = <RolesSection ctx={ctx} view={{ role: one(sp.role).slice(0, 40) || undefined, template: one(sp.template).slice(0, 40) || undefined, from: one(sp.from).slice(0, 40) || undefined, compare: list(sp.compare), diff: one(sp.diff) === "1" }} />;
  }
  else if (section === "halls") body = <HallsSection ctx={ctx} />;
  else if (section === "counters") body = <CountersSection ctx={ctx} />;
  else if (section === "pipelines") body = <PipelinesSection ctx={ctx} />;
  else if (section === "providers") body = <ProvidersSection ctx={ctx} />;
  else if (section === "shifts") body = <ShiftsSection ctx={ctx} week={one(sp.week) || null} />;
  else if (section === "displays") body = <DisplaysSection ctx={ctx} checkedAt={new Date().getTime()} />;
  else if (section === "booking-links") body = <BookingLinksSection ctx={ctx} />;
  else if (section === "messaging") body = <MessagingSection ctx={ctx} />;
  else if (section === "tags") body = <TagsSection ctx={ctx} />;
  else if (section === "privacy") body = <PrivacySection ctx={ctx} page={page} />;
  else if (section === "subscription") body = <SubscriptionSection ctx={ctx} />;
  else if (section === "words") body = <WordsSection ctx={ctx} scope={one(sp.scope) === "location" ? "location" : "organisation"} q={one(sp.q).slice(0, 40)} />;
  else if (section === "audit") {
    const day = (v: string, end = false) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T${end ? "23:59:59" : "00:00:00"}Z` : undefined);
    body = (
      <AuditSection
        ctx={ctx}
        page={page}
        filters={{
          from: day(one(sp.from)), to: day(one(sp.to), true), action: one(sp.action).slice(0, 80) || undefined,
          resource_type: one(sp.resource_type).slice(0, 40) || undefined, resource_id: one(sp.resource_id).slice(0, 80) || undefined,
          about_user: uuid(one(sp.about_user)), actor_user_id: uuid(one(sp.actor_user_id)), location_id: uuid(one(sp.location_id)),
        }}
      />
    );
  }

  const groupTitles = Object.fromEntries(SETTINGS_GROUPS.map((g) => [g, settingsGroupTitle(t, g)])) as Record<SettingsGroup, string>;

  return (
    <PageFrame ctx={ctx} crumb={current.organisationLevel || !ctx.currentLocation ? "Settings" : `Settings · ${ctx.currentLocation.shortName}`} title={current.label}>
      <div className="grid grid-cols-1 gap-4 desktop:grid-cols-[var(--subnav)_minmax(0,1fr)] desktop:gap-6">
        <SettingsSubNav sections={visible} active={section} groupTitles={groupTitles} />
        <div className="min-w-0">{body}</div>
      </div>
    </PageFrame>
  );
}
