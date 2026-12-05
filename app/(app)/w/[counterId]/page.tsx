import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel, Table, Td } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { myCounters } from "@/lib/server/counters";
import { listProviders, listShifts } from "@/lib/server/setup-queries";
import { FrontDesk, type DeskView } from "@/components/arrival/front-desk";
import { rpc } from "@/lib/server/rpc";
import { ProviderScreen } from "@/components/calling/provider-screen";
import type { CounterView } from "@/components/calling/types";

export async function generateMetadata({ params }: PageProps<"/w/[counterId]">): Promise<Metadata> {
  const { counterId } = await params;
  const ctx = await getShellContext();
  const c = ctx.currentLocation ? (await myCounters(ctx.currentLocation.id)).find((x) => x.id === counterId) : undefined;
  return { title: `${c?.name ?? "Workspace"} · ${ctx.organisation.name}` };
}

/**
 * Counter workspace (ux-spec §5.1 `/w/{counterId}`): the front desk (phase 4) and the provider
 * screen (phase 5); other counter types show today's shifts until their phase.
 */
export default async function WorkspacePage({ params }: PageProps<"/w/[counterId]">) {
  const { counterId } = await params;
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const loc = ctx.currentLocation;
  if (!loc) notFound();
  const counter = (await myCounters(loc.id)).find((c) => c.id === counterId);
  if (!counter) notFound();
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  if (counter.type === "front_desk") {
    const view = await rpc<DeskView>("front_desk_view", { p_location_id: loc.id, p_counter_id: counter.id });
    return (
      <PageFrame ctx={ctx} crumb={`Workspaces / ${t("{Counter_type.front_desk}")}`} title={counter.name}>
        {view.ok ? (
          <FrontDesk
            labels={ctx.labels} view={view.data} locationId={loc.id} counterId={counter.id} countryCode={ctx.organisation.countryCode}
            organisationName={ctx.organisation.name} timeZone={loc.timeZone} timeFormat={ctx.clock.timeFormat}
            canWalkIn={can("visits.walk_in")} canCheckIn={can("visits.create")} canNoMobile={can("bookings.no_mobile")}
            canOverride={can("caps.override")} canReprint={can("visits.reprint")}
          />
        ) : <Panel><p className="text-body text-bad">{t("This {counter} could not load. Refresh to try again.")}</p></Panel>}
      </PageFrame>
    );
  }
  if (counter.type === "service") {
    const view = await rpc<CounterView>("counter_view", { p_counter_id: counter.id });
    const first = view.ok ? view.data.shift?.provider_name.trim().split(/\s+/)[0] : undefined;
    return (
      <PageFrame ctx={ctx} crumb={`Workspaces / ${t("{Counter_type.service}")}`} title={first ? `${counter.name} · ${first}` : counter.name}>
        {view.ok ? (
          <ProviderScreen labels={ctx.labels} view={view.data} timeZone={loc.timeZone ?? ctx.clock.timeZone} timeFormat={ctx.clock.timeFormat}
            canDirect={can("direct_tokens.create")} />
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
    <PageFrame ctx={ctx} crumb={t.word(`counter_type.${counter.type}` as Parameters<typeof t.word>[0])} title={counter.name}>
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
