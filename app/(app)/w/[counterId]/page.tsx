import { businessDate } from "@/lib/time/clock";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel, Table, Td } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { listProviders, listShifts } from "@/lib/setup/data";
import { FrontDesk, type DeskView } from "@/components/arrival/front-desk";
import { OfflineDesk } from "@/components/arrival/offline-desk-part";
import { ProviderScreen } from "@/components/calling/provider-screen";
import type { CounterView } from "@/components/calling/types";
import type { TouchpointView } from "@/components/onward/touchpoint-screen";
import type { PipelineView } from "@/components/onward/pipeline-screen";
import type { DeskLists } from "@/components/onward/desk-extras";
import { HealthChips } from "@/components/tv/health-chip";
import { phoneCodeOf, placeSuffix } from "@/lib/context/types";
import { HallDesk, PipelineScreen, TouchpointScreen } from "@/components/calling/large-screens";
import { DeskTabs } from "@/components/arrival/desk-tabs";
import { loadWorkspace } from "@/lib/server/workspace";

type Part<T> = { ok: true; data: T } | { ok: false; code: string };

const hallOf = (tab: string | string[] | undefined) => (typeof tab === "string" && /^[0-9a-f-]{36}$/i.test(tab) ? tab : null);

export async function generateMetadata({ params, searchParams }: PageProps<"/w/[counterId]">): Promise<Metadata> {
  const [{ counterId }, { tab }] = await Promise.all([params, searchParams]);
  const ctx = await getShellContext();
  const w = ctx.currentLocation ? await loadWorkspace(ctx.currentLocation.id, counterId, hallOf(tab)) : null;
  const c = w?.ok ? w.data.counter : null;
  return { title: `${c?.name ?? "Workspace"}${placeSuffix(ctx)}` };
}

/**
 * Counter workspace (ux-spec §5.1 `/w/{counterId}`): the front desk (phase 4), the provider
 * screen (phase 5), touchpoints and pipelines (phase 6); a display counter shows today's shifts.
 */
export default async function WorkspacePage({ params, searchParams }: PageProps<"/w/[counterId]">) {
  const [{ counterId }, { tab: tabParam }] = await Promise.all([params, searchParams]);
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const loc = ctx.currentLocation;
  if (!loc) notFound();
  // One call for the whole workspace (v6 §13.3 C5): the page reads in two waves, the shell then this.
  const ws = await loadWorkspace(loc.id, counterId, hallOf(tabParam));
  const w = ws.ok ? ws.data : null;
  const counter = w?.counter;
  if (!w || !counter) notFound();
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const health = w.health;
  const bound = health?.ok ? health.data.displays.filter((d) => d.counter_ids.includes(counter.id)) : [];
  const chips = <HealthChips displays={bound} timeZone={loc.timeZone ?? ctx.clock.timeZone} timeFormat={ctx.clock.timeFormat} word={t("{Counter_type.display}")} />;
  if (counter.type === "front_desk") {
    // The waiting areas this desk runs (D-0139): a tab each, when the role can run a queue.
    const halls = w.halls ?? [];
    const hallTab = typeof tabParam === "string" ? halls.find((h) => h.id === tabParam) : undefined;
    const tabs = halls.length ? (
      <DeskTabs counterId={counter.id} active={hallTab?.id ?? null} deskLabel={counter.name}
        halls={halls.map((h) => ({ id: h.id, label: h.name ?? t.word("hall") }))} />
    ) : null;
    if (hallTab && w.hall_view) {
      const hv = w.hall_view;
      return (
        <PageFrame ctx={ctx} actions={chips} crumb={`Workspaces / ${t("{Counter_type.front_desk}")}`} title={counter.name}>
          {tabs}
          {hv.ok ? (
            <HallDesk labels={ctx.labels} view={hv.data} timeZone={loc.timeZone ?? ctx.clock.timeZone} timeFormat={ctx.clock.timeFormat}
              canTransfer={can("transfers.create")} canReturning={can("returning.create")} />
          ) : <Panel><p className="text-body text-bad">{t("This {hall} could not load. Refresh to try again.")}</p></Panel>}
        </PageFrame>
      );
    }
    const view = (w.view ?? { ok: false, code: "unexpected" }) as Part<DeskView>;
    const lists = (w.lists ?? { ok: false, code: "unexpected" }) as Part<DeskLists>;
    return (
      <PageFrame ctx={ctx} actions={chips} crumb={`Workspaces / ${t("{Counter_type.front_desk}")}`} title={counter.name}>
        {tabs}
        {view.ok ? (
          <>
          {can("visits.walk_in") || can("visits.create") ? (
            <OfflineDesk frame={{
              entity_id: ctx.organisation.id, user_id: ctx.user.id, location_id: loc.id, counter_id: counter.id, organisation: ctx.organisation.name, location: loc.name,
              labels: ctx.labels, country_code: phoneCodeOf(ctx), time_zone: loc.timeZone, time_format: ctx.clock.timeFormat, date_format: ctx.clock.dateFormat,
              can_walk_in: can("visits.walk_in"), can_no_mobile: can("bookings.no_mobile"),
            }} />
          ) : null}
          <FrontDesk
            labels={ctx.labels} view={view.data} locationId={loc.id} counterId={counter.id} countryCode={phoneCodeOf(ctx)}
            organisationName={ctx.organisation.name} timeZone={loc.timeZone} timeFormat={ctx.clock.timeFormat}
            canWalkIn={can("visits.walk_in")} canCheckIn={can("visits.create")} canNoMobile={can("bookings.no_mobile")}
            canOverride={can("caps.override")} canReprint={can("visits.reprint")}
            lists={lists.ok ? lists.data : null} canCheckout={can("visits.checkout")} canTag={can("tags.assign")}
          />
          </>
        ) : <Panel><p className="text-body text-bad">{t("This {counter} could not load. Refresh to try again.")}</p></Panel>}
      </PageFrame>
    );
  }
  if (counter.type === "service") {
    const view = (w.view ?? { ok: false, code: "unexpected" }) as Part<CounterView>;
    const pipes = w.pipes ?? null;
    const sendTo = pipes?.ok ? pipes.data.entry_for.map((p) => ({ id: p.id, name: p.name })) : [];
    // The provider's full name ("Dr. A Kumar" stays whole): never cut at a space or a dot.
    const first = view.ok ? view.data.shift?.provider_name.trim() : undefined;
    return (
      <PageFrame ctx={ctx} actions={chips} crumb={`Workspaces / ${t("{Counter_type.service}")}`} title={first ? `${counter.name} · ${first}` : counter.name}>
        {view.ok ? (
          <ProviderScreen labels={ctx.labels} view={view.data} timeZone={loc.timeZone ?? ctx.clock.timeZone} timeFormat={ctx.clock.timeFormat}
            canDirect={can("direct_tokens.create")} sendTo={sendTo} />
        ) : <Panel><p className="text-body text-bad">{t("This {counter} could not load. Refresh to try again.")}</p></Panel>}
      </PageFrame>
    );
  }
  if (counter.type === "touchpoint") {
    const view = (w.view ?? { ok: false, code: "unexpected" }) as Part<TouchpointView>;
    const tz0 = loc.timeZone ?? ctx.clock.timeZone;
    const today0 = businessDate(new Date(), tz0, loc.dayStartHour);
    const booking = can("bookings.create") ? {
      locationId: loc.id, locationName: loc.name, organisationName: ctx.organisation.name, countryCode: phoneCodeOf(ctx),
      timeZone: tz0, timeFormat: ctx.clock.timeFormat, today: today0, canNoMobile: can("bookings.no_mobile"), canOverride: can("caps.override"),
    } : null;
    return (
      <PageFrame ctx={ctx} actions={chips} crumb={`Workspaces / ${t("{Counter_type.touchpoint}")}`} title={counter.name}>
        {view.ok ? (
          <TouchpointScreen labels={ctx.labels} view={view.data} timeZone={tz0} timeFormat={ctx.clock.timeFormat}
            canReprintPermission={can("visits.reprint")} booking={booking} />
        ) : <Panel><p className="text-body text-bad">{t("This {counter} could not load. Refresh to try again.")}</p></Panel>}
      </PageFrame>
    );
  }
  if (counter.type === "pipeline") {
    const view = (w.view ?? { ok: false, code: "unexpected" }) as Part<PipelineView>;
    return (
      <PageFrame ctx={ctx} actions={chips} crumb={`Workspaces / ${t("{Counter_type.pipeline}")}`} title={counter.name}>
        {view.ok ? (
          <PipelineScreen labels={ctx.labels} view={view.data} timeZone={loc.timeZone ?? ctx.clock.timeZone} timeFormat={ctx.clock.timeFormat} dateStyle={ctx.clock.dateFormat}
            countryCode={phoneCodeOf(ctx)} organisationName={ctx.organisation.name} canCreate={can("orders.create")} canOtc={can("orders.otc_token")}
            canAdvance={can("orders.advance")} autoSlip />
        ) : <Panel><p className="text-body text-bad">{t("This {counter} could not load. Refresh to try again.")}</p></Panel>}
      </PageFrame>
    );
  }
  const tz = loc.timeZone ?? ctx.clock.timeZone;
  const today = businessDate(new Date(), tz, loc.dayStartHour);
  const [shifts, { rows: providers }] = await Promise.all([listShifts(loc.id, today, today), listProviders()]);
  const mine = shifts.filter((s) => s.counter_id === counter.id);
  const time = (iso: string) => new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: ctx.clock.timeFormat === "12h", timeZone: tz }).format(new Date(iso));
  return (
    <PageFrame ctx={ctx} actions={chips} crumb={t.word(`counter_type.${counter.type}` as Parameters<typeof t.word>[0])} title={counter.name}>
      <Panel title={t("Today's {shift_plural}")} meta={loc.name} bodyClassName="">
        <Table head={[t("{Provider}"), "From", "To", t("Limits (pre-book/{walk_in}/online)")]} empty={mine.length ? undefined : t("No {shift_plural} on this {counter} today.")}>
          {mine.map((s) => (
            <tr key={s.id}>
              <Td className="font-semibold">{providers.find((p) => p.id === s.provider_id)?.name ?? "—"}</Td>
              <Td mono>{time(s.starts_at)}</Td>
              <Td mono>{time(s.ends_at)}</Td>
              <Td mono>{[s.prebook_cap, s.walkin_cap, s.online_cap].map((x) => x ?? "–").join("/")}</Td>
            </tr>
          ))}
        </Table>
      </Panel>
    </PageFrame>
  );
}
