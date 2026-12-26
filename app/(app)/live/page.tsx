import type { Metadata } from "next";
import { firstOf } from "@/lib/format/shown";
import { Kpi, KpiStrip } from "@/components/reports/kpi";
import { LiveRefresh } from "@/components/reports/live-refresh";
import { liveTopics } from "@/lib/reports/topics";
import { Forbidden } from "@/components/shell/forbidden";
import { PageFrame } from "@/components/shell/page-frame";
import { Badge, Panel } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { typicalNote } from "@/lib/derivations/calling";
import { formatCell } from "@/lib/reports/catalogue";
import { messageFor } from "@/lib/server/errors";
import { liveView } from "@/lib/reports/data";
import { rpc } from "@/lib/server/rpc";
import { ReviewButton } from "@/components/reports/offline-review";
import { formatTimeOf } from "@/lib/time/clock";
import { placeSuffix } from "@/lib/context/types";

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getShellContext();
  return { title: `Live view${placeSuffix(ctx)}` };
}

/** Event kinds in plain words for the log; unknown kinds show their key. */
const EVENT_TEXT: Record<string, string> = {
  "visit.checked_in": "Checked in", "visit.checked_out": "{Checkout}", "queue.called": "Called", "queue.recalled": "Called again",
  "queue.served": "Served", "queue.missed": "{Missed}", "queue.moved_back": "Moved back", "queue.transferred_out": "{Transferred} out",
  "queue.transferred_in": "{Transferred} in", "queue.left": "Walked out", "queue.returned": "{Returning}", "touch.tapped": "Tapped",
  "pipeline.opened": "{Order} opened", "pipeline.started": "{Order} started", "pipeline.ready": "{Ready}", "pipeline.collected": "Collected",
  "booking.created": "{Booking} made", "booking.cancelled": "{Booking} cancelled", "booking.moved": "{Booking} moved",
  "booking.refused": "{Booking} refused by the buffer", "prompt.shown": "Prompt raised", "prompt.answered": "Prompt answered",
  "event.undone": "Undone", "guard.override": "Guard overridden", "no_mobile.used": "No-mobile {booking}",
};
const HALL_BAND = (pct: number) => (pct >= 100 ? "bg-fill-black" : pct >= 90 ? "bg-fill-red" : pct >= 70 ? "bg-fill-amber" : pct >= 40 ? "bg-fill-blue" : "bg-fill-green");

const OFFLINE_REASON: Record<string, string> = {
  possible_duplicate: "May repeat a check-in made meanwhile", past_hard_cap: "Passed a hard cap", shift_cancelled: "The {shift} was cancelled",
  shift_over: "The {shift} was over when it was sent", booking_closed: "The {booking} was closed meanwhile", day_over: "Sent after the day had ended",
};

/** Live view (ux-spec 10.11, template C): read-only, refreshed live and every 15 seconds. */
export default async function LivePage() {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const can = (p: string) => ctx.user.isSuperAdmin || ctx.permissions.has(p);
  const loc = ctx.currentLocation;
  if (!loc || !can("live.view")) return <PageFrame ctx={ctx} crumb="" title="Live view"><Forbidden ctx={ctx} /></PageFrame>;
  const [res, offline] = await Promise.all([
    liveView(loc.id),
    rpc<{ id: string; occurred_at: string; reasons: string[]; token: string; provider: string | null; reviewed: boolean }[]>("offline_review_list", { p_location_id: loc.id }),
  ]);
  const { rows: replays, more: moreReplays } = firstOf(offline.ok ? offline.data : [], 100);
  const canReview = can("caps.override");
  if (!res.ok) {
    return (
      <PageFrame ctx={ctx} crumb={loc.name} title="Live view">
        <div className="qd-msg qd-msg--danger"><div className="qd-msg__body">{t(messageFor(res.code))}</div></div>
      </PageFrame>
    );
  }
  const d = res.data;
  const time = (iso: string) => formatTimeOf(iso, loc.timeZone, ctx.clock.timeFormat);
  const seconds = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: loc.timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: ctx.clock.timeFormat === "12h" }).format(new Date(iso));
  const heartbeatAgo = d.last_heartbeat ? Math.max(0, Math.round((Date.parse(d.now) - Date.parse(d.last_heartbeat)) / 1000)) : null;

  return (
    <PageFrame ctx={ctx} crumb={loc.name} title="Live view">
      <LiveRefresh topics={liveTopics(loc.id, d.halls)} />
      <KpiStrip>
        <Kpi label="Check-ins" value={d.checkins} context="since opening" />
        <Kpi label="Waiting" value={d.waiting} context={t("{n} {hall_plural}", { n: d.halls.length })} />
        <Kpi label={t("With a {provider} now")} value={d.in_service} />
        <Kpi label={t("{Counter_type.pipeline} open")} value={d.pipeline_open} context={t("{n} {ready}", { n: d.pipeline_ready })} />
        <Kpi label="Screens online" value={`${d.tvs_online} / ${d.tvs}`} tone={d.tvs_online < d.tvs ? "bad" : undefined}
          context={heartbeatAgo !== null ? `heartbeat ${heartbeatAgo} s ago` : "none paired"} />
        <Kpi label="Prompts" value={d.prompts} context="raised today" />
      </KpiStrip>

      <div className="grid gap-4 mid:grid-cols-12">
        <Panel className="mid:col-span-7" title={t("{Queue_plural}")} bodyClassName="">
          <div className="overflow-x-auto" tabIndex={0}>
            <table className="w-full border-collapse text-table">
              <thead>
                <tr className="h-10 bg-sunken text-left text-caption font-medium text-ink-3">
                  <th className="px-3.5">{t("{Provider}")}</th><th className="px-3.5">{t("{Counter}")}</th>
                  <th className="px-3.5 text-right">Waiting</th><th className="px-3.5 text-right">Projected wait</th>
                  <th className="px-3.5 text-right">{t("Typical {service_time}")}</th><th className="px-3.5 text-right">Finish</th><th className="px-3.5">Screen</th>
                </tr>
              </thead>
              <tbody>
                {d.providers.map((p) => (
                  <tr key={p.shift_id} className="border-b border-line">
                    <td className="h-11.5 px-3.5 font-semibold">{p.provider}</td>
                    <td className="px-3.5 text-ink-2">{p.counter ?? "—"}</td>
                    <td className="figures px-3.5 text-right">{p.waiting}</td>
                    <td className="figures px-3.5 text-right">{formatCell("min", p.projected_wait_min)}</td>
                    <td className="figures px-3.5 text-right">{formatCell("min", p.median_min)} <span className="text-caption text-ink-3">{typicalNote(p.typical_source)}</span></td>
                    <td className={`figures px-3.5 text-right ${p.over_minutes > 0 ? "text-bad" : ""}`}>{p.projected_finish ? time(p.projected_finish) : "—"}</td>
                    <td className="px-3.5">{p.tv === null ? <span className="text-ink-3">—</span> : p.tv === "online" ? <Badge tone="ok">Online</Badge> : <Badge tone="bad">Offline</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.providers.length === 0 ? <p className="p-6 text-center text-table text-ink-3">{t("No {provider} is on a {shift} today.")}</p> : null}
          </div>
        </Panel>

        <Panel className="mid:col-span-5" title={t("{Hall_plural}")} bodyClassName="flex flex-col gap-4 p-4">
          {d.halls.map((h) => {
            const pct = Math.round((100 * h.occupied) / (h.seats || 1));
            return (
              <div key={h.hall_id} className="flex flex-col gap-1.5">
                <div className="flex items-baseline gap-2">
                  <span className="flex-1 font-semibold">{h.hall ?? t("{Hall}")}</span>
                  <span className="figures text-table text-ink-2">{h.occupied} / {h.seats} · {pct}%</span>
                </div>
                <div className="h-3 bg-sunken"><div className={`h-full ${HALL_BAND(pct)}`} style={{ width: `${Math.min(100, pct)}%` }} /></div>
              </div>
            );
          })}
          <div className="flex flex-wrap gap-3 text-caption text-ink-3">
            {[["bg-fill-green", "Under 40%"], ["bg-fill-blue", "40–69%"], ["bg-fill-amber", "70–89%"], ["bg-fill-red", "90–99%"], ["bg-fill-black", "Full"]].map(([c, l]) => (
              <span key={l} className="flex items-center gap-1.5"><span className={`size-2.5 ${c}`} />{l}</span>
            ))}
          </div>
        </Panel>

        {replays.length ? (
          <Panel className="mid:col-span-12" title="Checked in offline" meta={t("Sent from a {counter_type.front_desk} after the connection returned")} bodyClassName="">
            <ul>
              {replays.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5 text-table">
                  <span className="figures w-20 text-ink-2">{time(r.occurred_at)}</span>
                  <span className="figures font-semibold">{r.token}</span>
                  <span className="text-ink-2">{r.provider ?? "—"}</span>
                  <span className="flex-1 text-caption text-ink-3">
                    {r.reasons.length ? r.reasons.map((x) => t(OFFLINE_REASON[x] ?? "")).filter(Boolean).join(" · ") : "Nothing to check"}
                  </span>
                  {r.reviewed ? (r.reasons.some((x) => x !== "day_over") ? <Badge tone="ok">Reviewed</Badge> : null) : canReview ? <ReviewButton id={r.id} /> : null}
                </li>
              ))}
              {moreReplays ? <li className="px-4 py-2.5 text-caption text-ink-3">{replays.some((r) => !r.reviewed) ? "Showing 100, those to review first. The others show here as these are reviewed." : "Showing the last 100."}</li> : null}
            </ul>
          </Panel>
        ) : null}

        <Panel className="mid:col-span-12" title="Event log" meta="Newest first · last 50" bodyClassName="">
          <div className="overflow-x-auto" tabIndex={0}>
            <table className="w-full border-collapse text-table">
              <thead>
                <tr className="h-10 bg-sunken text-left text-caption font-medium text-ink-3">
                  <th className="px-3.5">Time</th><th className="px-3.5">Event</th><th className="px-3.5">{t("{Token}")}</th>
                  <th className="px-3.5">{t("{Counter}")}</th><th className="px-3.5">By</th><th className="px-3.5">Detail</th>
                </tr>
              </thead>
              <tbody>
                {d.events.map((e) => (
                  <tr key={e.id} className="border-b border-line">
                    <td className="figures h-11.5 px-3.5 text-ink-2">{seconds(e.at)}</td>
                    <td className="px-3.5">{t(EVENT_TEXT[e.kind] ?? e.kind)}</td>
                    <td className="figures px-3.5 font-semibold">{e.token ?? "—"}</td>
                    <td className="px-3.5 text-ink-2">{e.counter ?? "—"}</td>
                    <td className="px-3.5 text-ink-2">{e.by ?? "—"}</td>
                    <td className="px-3.5 text-caption text-ink-3">{[e.provider, e.undone ? "reverses an earlier action" : null].filter(Boolean).join(" · ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.events.length === 0 ? <p className="p-6 text-center text-table text-ink-3">Nothing has happened yet today.</p> : null}
          </div>
        </Panel>
      </div>
    </PageFrame>
  );
}
