import { realDate } from "@/lib/time/days";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AuditSection } from "@/components/settings/audit-section";
import { AiAssistantSection } from "@/components/settings/ai-assistant-section";
import { filtersFrom } from "@/lib/ai/data";
import { LocationsSection } from "@/components/settings/locations-section";
import { OrganisationSection } from "@/components/settings/organisation-section";
import { RulesSection } from "@/components/settings/rules-section";
import { MessagingSection } from "@/components/settings/messaging-section";
import { PrivacySection } from "@/components/settings/privacy-section";
import { RolesSection } from "@/components/settings/roles-section";
import { BookingLinksSection, CountersSection, DisplaysSection, HallsSection, PipelinesSection, ProvidersSection, TagsSection } from "@/components/settings/setup-sections";
import { HolidaysSection } from "@/components/settings/holidays-section";
import { LetterheadSection } from "@/components/settings/letterhead-section";
import { ReasonsSection } from "@/components/settings/reasons-section";
import { ShiftPatternsSection } from "@/components/settings/shifts-section";
import { TemplatesSection } from "@/components/settings/templates-section";
import { SectionTabs } from "@/components/settings/layout";
import { UsersSection } from "@/components/settings/users-section";
import { SessionsSection } from "@/components/settings/sessions-section";
import { SettingsSubNav } from "@/components/settings/sub-nav";
import { WordsSection } from "@/components/settings/words-section";
import { PageFrame } from "@/components/shell/page-frame";
import { toAllowedPage } from "@/lib/nav/allowed";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { MOVED_SECTIONS, canSee, settingsSections } from "@/lib/nav/settings";
import { SHIFTS_MOVED_TO, headOf, screenById } from "@/lib/settings/screens";
import { SubscriptionSection } from "@/components/settings/subscription-section";
import { placeSuffix } from "@/lib/context/types";

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getShellContext();
  return { title: `Settings${placeSuffix(ctx)}` };
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const uuid = (v: string) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v : undefined);

/** Settings (template E; v6 §8, D-0155): the grouped menu on the left, the screen on the right. */
export default async function SettingsPage({ params, searchParams }: PageProps<"/settings/[section]">) {
  const { section } = await params;
  const sp = await searchParams;
  const ctx = await getShellContext();
  // Moved sections keep their old links (D-0109, D-0130, D-0155); the old {location} page opens the current one.
  if (section === "shifts") redirect(SHIFTS_MOVED_TO);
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
  // v6 §8.4: a screen without View is not shown; a link to one opens the first screen the user can see.
  if (!canSee(current, can)) { if (visible[0]) redirect(`/settings/${visible[0].id}`); toAllowedPage(ctx); }
  const page = Math.max(1, Number(one(sp.page)) || 1);
  const screen = screenById(section)!;
  const scope = one(sp.scope) === "organisation" || !ctx.currentLocation ? "organisation" : "location";

  let body: React.ReactNode;
  if (section === "ai-assistant") body = <AiAssistantSection ctx={ctx} filters={filtersFrom(sp)} />;
  else if (headOf(screen) === "rule" && section !== "messaging") body = <RulesSection ctx={ctx} screen={screen} scope={scope} />;
  else if (section === "organisation") body = <OrganisationSection ctx={ctx} />;
  else if (section === "locations") body = <LocationsSection ctx={ctx} id={one(sp.id).slice(0, 40)} tab={one(sp.tab).slice(0, 20)} q={one(sp.q).slice(0, 60)} />;
  else if (section === "users" && one(sp.view) === "sessions" && ctx.user.isSuperAdmin) body = <SessionsSection ctx={ctx} userId={uuid(one(sp.user))} />;
  else if (section === "users") body = <UsersSection ctx={ctx} page={page} q={one(sp.q).slice(0, 60)} role={one(sp.role).slice(0, 40)} status={one(sp.status).slice(0, 20)} at={one(sp.at).slice(0, 40)} twoFactor={one(sp.two_factor).slice(0, 10)} />;
  else if (section === "roles") {
    const list = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => x.slice(0, 40));
    body = <RolesSection ctx={ctx} view={{ role: one(sp.role).slice(0, 40) || undefined, template: one(sp.template).slice(0, 40) || undefined, from: one(sp.from).slice(0, 40) || undefined, compare: list(sp.compare), diff: one(sp.diff) === "1", remove: one(sp.remove) === "1" }} />;
  }
  else if (section === "halls") body = <HallsSection ctx={ctx} />;
  else if (section === "counters") body = <CountersSection ctx={ctx} />;
  else if (section === "pipelines") body = <PipelinesSection ctx={ctx} />;
  else if (section === "providers") body = <ProvidersSection ctx={ctx} />;
  else if (section === "shift-patterns") body = <ShiftPatternsSection ctx={ctx} />;
  else if (section === "holidays") body = <HolidaysSection ctx={ctx} q={one(sp.q).slice(0, 60)} show={one(sp.show).slice(0, 10)} />;
  else if (section === "displays") body = <DisplaysSection ctx={ctx} checkedAt={new Date().getTime()} />;
  else if (section === "booking-links") body = <BookingLinksSection ctx={ctx} />;
  else if (section === "messaging") body = <MessagingSection ctx={ctx} view={one(sp.view).slice(0, 20)} />;
  else if (section === "templates") body = <TemplatesSection ctx={ctx} tab={one(sp.tab)} />;
  else if (section === "tags") body = <TagsSection ctx={ctx} q={one(sp.q).slice(0, 60)} show={one(sp.show).slice(0, 10)} />;
  else if (section === "letterhead") body = <LetterheadSection ctx={ctx} of={one(sp.of).slice(0, 40)} q={one(sp.q).slice(0, 60)} show={one(sp.show).slice(0, 10)} />;
  else if (section === "reasons") body = <ReasonsSection ctx={ctx} q={one(sp.q).slice(0, 60)} show={one(sp.show).slice(0, 10)} />;
  else if (section === "subscription") body = <SubscriptionSection ctx={ctx} />;
  else if (section === "words") body = <WordsSection ctx={ctx} scope={one(sp.scope) === "location" ? "location" : "organisation"} q={one(sp.q).slice(0, 40)} />;
  else if (section === "audit") {
    // Audit Trail: the change log, and a Privacy requests tab for privacy.manage (v6 §8, D-0156).
    const canLog = can("audit.view");
    const canPrivacy = can("privacy.manage");
    const tab = (one(sp.tab) === "privacy" && canPrivacy) || !canLog ? "privacy" : "changes";
    const tabs = canLog && canPrivacy ? (
      <SectionTabs label="Audit Trail" active={tab} tabs={[
        { id: "changes", label: "Changes", href: "/settings/audit" },
        { id: "privacy", label: "Privacy requests", href: "/settings/audit?tab=privacy" },
      ]} />
    ) : null;
    body = tab === "privacy" ? <PrivacySection ctx={ctx} page={page} tabs={tabs} /> : (
      <AuditSection
        ctx={ctx}
        page={page}
        tabs={tabs}
        filters={{
          from: realDate(one(sp.from)), to: realDate(one(sp.to)), action: one(sp.action).slice(0, 80) || undefined,
          resource_type: one(sp.resource_type).slice(0, 40) || undefined, resource_id: one(sp.resource_id).slice(0, 80) || undefined,
          about_user: uuid(one(sp.about_user)), actor_user_id: uuid(one(sp.actor_user_id)), location_id: uuid(one(sp.location_id)),
        }}
      />
    );
  }

  return (
    <PageFrame ctx={ctx} crumb={current.organisationLevel || !ctx.currentLocation ? "Settings" : `Settings · ${ctx.currentLocation.shortName}`} title={current.label}>
      <div className="grid grid-cols-1 gap-4 desktop:grid-cols-[var(--subnav)_minmax(0,1fr)] desktop:gap-6">
        <SettingsSubNav sections={visible} active={section} />
        <div className="min-w-0">{body}</div>
      </div>
    </PageFrame>
  );
}
