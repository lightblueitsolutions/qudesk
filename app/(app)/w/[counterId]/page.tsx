import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel, Table, Td } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { myCounters } from "@/lib/server/counters";
import { listProviders, listShifts } from "@/lib/server/setup-queries";
import { FrontDesk, type DeskView } from "@/components/arrival/front-desk";
import { OfflineDesk } from "@/components/arrival/offline-desk";
import { rpc } from "@/lib/server/rpc";
import { ProviderScreen } from "@/components/calling/provider-screen";
import type { CounterView } from "@/components/calling/types";
import { TouchpointScreen, type TouchpointView } from "@/components/onward/touchpoint-screen";
import { PipelineScreen, type PipelineView } from "@/components/onward/pipeline-screen";
import type { DeskLists } from "@/components/onward/desk-extras";
import { HealthChips, type DisplayHealthRow } from "@/components/tv/health-chip";
import { placeSuffix } from "@/lib/context/types";
import { HallDesk } from "@/components/calling/hall-desk";
import type { HallView } from "@/components/calling/types";
import { DeskTabs } from "@/components/arrival/desk-tabs";
import { deskHalls } from "@/lib/server/counters";

export async function generateMetadata({ params }: PageProps<"/w/[counterId]">): Promise<Metadata> {
  const { counterId } = await params;
  const ctx = await getShellContext();
  const c = ctx.currentLocation ? (await myCounters(ctx.currentLocation.id)).find((x) => x.id === counterId) : undefined;
  return { title: `${c?.name ?? "Workspace"}${placeSuffix(ctx)}` };
}

/**
 * Counter workspace (ux-spec §5.1 `/w/{counterId}`): the front desk (phase 4), the provider
 * screen (phase 5), touchpoints and pipelines (phase 6); a display counter shows today's shifts.
 */
export default async function WorkspacePage({ params, searchParams }: PageProps<"/w/[counterId]">) {
  const { counterId } = await params;
  const tabParam = (await searchParams).tab;
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const loc = ctx.currentLocation;
  if (!loc) notFound();
  const counter = (await myCounters(loc.id)).find((c) => c.id === counterId);
  if (!counter) notFound();
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const health = await rpc<{ displays: DisplayHealthRow[] }>("display_health", { p_location_id: loc.id });
  const bound = health.ok ? health.data.displays.filter((d) => d.counter_ids.includes(counter.id)) : [];
  const chips = <HealthChips displays={bound} timeZone={loc.timeZone ?? ctx.clock.timeZone} timeFormat={ctx.clock.timeFormat} word={t("{Counter_type.display}")} />;
  if (counter.type === "front_desk") {
    // The waiting areas this desk runs (D-0139): a tab each, when the role can run a queue.
    const halls = can("calls.manage") ? await deskHalls(counter.id, loc.id) : [];
    const hallTab = typeof tabParam === "string" ? halls.find((h) => h.id === tabParam) : undefined;
    const tabs = halls.length ? (
      <DeskTabs counterId={counter.id} active={hallTab?.id ?? null} deskLabel={counter.name}
        halls={halls.map((h) => ({ id: h.id, label: h.name ?? t.word("hall") }))} />
    ) : null;
    if (hallTab) {
      const hv = await rpc<HallView>("hall_desk_view", { p_hall_id: hallTab.id });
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
    const [view, lists] = await Promise.all([
      rpc<DeskView>("front_desk_view", { p_location_id: loc.id, p_counter_id: counter.id }),
      rpc<DeskLists>("front_desk_lists", { p_location_id: loc.id }),
    ]);
    return (
      <PageFrame ctx={ctx} actions={chips} crumb={`Workspaces / ${t("{Counter_type.front_desk}")}`} title={counter.name}>
        {tabs}
        {view.ok ? (
          <>
          {can("visits.walk_in") ? (
            <OfflineDesk labels={ctx.labels} locationId={loc.id} counterId={counter.id} countryCode={ctx.organisation.countryCode}
              timeZone={loc.timeZone} timeFormat={ctx.clock.timeFormat} canNoMobile={can("bookings.no_mobile")} />
          ) : null}
          <FrontDesk
            labels={ctx.labels} view={view.data} locationId={loc.id} counterId={counter.id} countryCode={ctx.organisation.countryCode}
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
    const [view, pipes] = await Promise.all([
      rpc<CounterView>("counter_view", { p_counter_id: counter.id }),
      can("orders.create") ? rpc<PipelineView>("pipeline_view", { p_counter_id: counter.id }) : Promise.resolve(null),
    ]);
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
    const view = await rpc<TouchpointView>("touchpoint_view", { p_counter_id: counter.id });
    const tz0 = loc.timeZone ?? ctx.clock.timeZone;
    const today0 = new Intl.DateTimeFormat("en-CA", { timeZone: tz0 }).format(new Date());
    const booking = can("bookings.create") ? {
      locationId: loc.id, locationName: loc.name, organisationName: ctx.organisation.name, countryCode: ctx.organisation.countryCode,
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
    const view = await rpc<PipelineView>("pipeline_view", { p_counter_id: counter.id });
    return (
      <PageFrame ctx={ctx} actions={chips} crumb={`Workspaces / ${t("{Counter_type.pipeline}")}`} title={counter.name}>
        {view.ok ? (
          <PipelineScreen labels={ctx.labels} view={view.data} timeZone={loc.timeZone ?? ctx.clock.timeZone} timeFormat={ctx.clock.timeFormat}
            countryCode={ctx.organisation.countryCode} canCreate={can("orders.create")} canOtc={can("orders.otc_token")}
            canAdvance={can("orders.advance")} autoSlip />
        ) : <Panel><p className="text-body text-bad">{t("This {counter} could not load. Refresh to try again.")}</p></Panel>}
      </PageFrame>
    );
  }
  const tz = loc.timeZone ?? ctx.clock.timeZone;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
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
