import type { Metadata } from "next";
import { firstOf } from "@/lib/format/shown";
import { Kpi, KpiStrip } from "@/components/reports/kpi";
import { LiveRefresh } from "@/components/reports/live-refresh";
import { liveTopics } from "@/lib/reports/topics";
import { toAllowedPage } from "@/lib/nav/allowed";
import { PageFrame } from "@/components/shell/page-frame";
import { Badge, num, Panel, Table, Td } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { typicalNote } from "@/lib/derivations/calling";
import { formatCell } from "@/lib/reports/catalogue";
import { messageFor } from "@/lib/server/errors";
import { liveView } from "@/lib/reports/data";
import { rpc } from "@/lib/server/rpc";
import { CorrectEvent } from "@/components/reports/correct-event";
import { ReviewButton } from "@/components/reports/offline-review";
import { eventText } from "@/lib/live/event-text";
import { formatTimeOf } from "@/lib/time/clock";
import { placeSuffix } from "@/lib/context/types";

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getShellContext();
  return { title: `Live view${placeSuffix(ctx)}` };
}

const HALL_BAND = (pct: number) => (pct >= 100 ? "bg-fill-black" : pct >= 90 ? "bg-fill-red" : pct >= 70 ? "bg-fill-amber" : pct >= 40 ? "bg-fill-blue" : "bg-fill-green");

const OFFLINE_REASON: Record<string, string> = {
  possible_duplicate: "May repeat a check-in made meanwhile", past_hard_cap: "Passed a hard cap", shift_cancelled: "The {shift} was cancelled",
  shift_over: "The {shift} was over when it was sent", booking_closed: "The {booking} was closed meanwhile", day_over: "Sent after the day had ended",
};

/** Live view (ux-spec 10.11, template C): refreshed live and every 15 seconds. */
export default async function LivePage() {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const can = (p: string) => ctx.user.isSuperAdmin || ctx.permissions.has(p);
  const loc = ctx.currentLocation;
  if (!loc || !can("live.view")) toAllowedPage(ctx);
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
  const correcting = d.events.some((e) => e.correctable);
  /** Somebody with two shifts today has two rows; the hours tell them apart. */
  const shiftsOf = (id: string) => d.providers.filter((x) => x.provider_id === id).length;
  const time = (iso: string) => formatTimeOf(iso, loc.timeZone, ctx.clock.timeFormat);
  const seconds = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: loc.timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: ctx.clock.timeFormat === "12h" }).format(new Date(iso)).toUpperCase();
  const heartbeatAgo = d.last_heartbeat ? Math.max(0, Math.round((Date.parse(d.now) - Date.parse(d.last_heartbeat)) / 1000)) : null;

  return (
    <PageFrame ctx={ctx} crumb={loc.name} title="Live view">
      <LiveRefresh topics={liveTopics(loc.id, d.halls)} />
      <KpiStrip>
        <Kpi label="Check-ins" value={d.checkins} context="since opening" />
        <Kpi label="Waiting" value={d.waiting} context={t(d.halls.length === 1 ? "{n} {hall}" : "{n} {hall_plural}", { n: d.halls.length })} />
        <Kpi label={t("With {provider_plural} now")} value={d.in_service} />
        <Kpi label={t("{Counter_type.pipeline} open")} value={d.pipeline_open} context={t("{n} {ready}", { n: d.pipeline_ready })} />
        <Kpi label="Screens online" value={`${d.tvs_online} / ${d.tvs}`} tone={d.tvs_online < d.tvs ? "bad" : undefined}
          context={heartbeatAgo !== null ? `heartbeat ${heartbeatAgo} s ago` : "none paired"} />
        <Kpi label="Prompts" value={d.prompts} context="raised today" />
      </KpiStrip>

      <div className="qd-split">
        <Panel title={t("{Queue_plural}")} bodyClassName="">
          <Table head={[t("{Provider}"), num("Waiting"), num("Projected wait"), num(t("Typical {service_time}")), "Finish", "Screen"]}
            empty={d.providers.length ? undefined : t("No {provider} is on a {shift} today.")}>
            {d.providers.map((p) => (
              <tr key={p.shift_id}>
                <Td><b className="font-semibold">{p.provider}</b><span className="figures block text-caption text-ink-3">{p.counter ?? "—"}{shiftsOf(p.provider_id) > 1 ? ` · ${time(p.starts_at)} to ${time(p.ends_at)}` : ""}</span></Td>
                <Td r>{p.waiting}</Td>
                <Td r>{formatCell("min", p.projected_wait_min)}</Td>
                <Td r>{formatCell("min", p.median_min)} <span className="text-caption text-ink-3">{typicalNote(p.typical_source)}</span></Td>
                <Td mono className={p.over_minutes > 0 ? "text-bad" : ""}>{p.projected_finish ? time(p.projected_finish) : "—"}</Td>
                <Td nowrap>{p.tv === null ? <span className="text-ink-3">—</span> : (
                  <span className={`inline-flex items-center gap-1.5 ${p.tv === "online" ? "" : "text-bad"}`}><span aria-hidden className={`size-2 rounded-full ${p.tv === "online" ? "bg-link-ok" : "bg-link-down"}`} />{p.tv === "online" ? "Online" : "Offline"}</span>
                )}</Td>
              </tr>
            ))}
          </Table>
        </Panel>

        <Panel title={t("{Hall_plural}")} bodyClassName="flex flex-col gap-4 px-4 pt-1.5 pb-4">
          {d.halls.map((h) => {
            const pct = Math.round((100 * h.occupied) / (h.seats || 1));
            return (
              <div key={h.hall_id}>
                <p className="mb-2 flex items-baseline gap-2"><b className="min-w-0 flex-1 font-semibold">{h.hall ?? t("{Hall}")}</b><span className="figures">{h.occupied} / {h.seats} · {pct}%</span></p>
                <div className="h-2 overflow-hidden rounded-xs bg-sunken"><div className={`h-full rounded-xs ${HALL_BAND(pct)}`} style={{ width: `${Math.min(100, pct)}%` }} /></div>
              </div>
            );
          })}
          <div className="qd-legend">
            {[["bg-fill-green", "Under 40%"], ["bg-fill-blue", "40–69%"], ["bg-fill-amber", "70–89%"], ["bg-fill-red", "90–99%"], ["bg-fill-black", "Full"]].map(([c, l]) => (
              <span key={l}><i className={c} />{l}</span>
            ))}
          </div>
        </Panel>
      </div>

      {replays.length ? (
        <Panel title="Checked in offline" meta={t("Sent from a {counter_type.front_desk} after the connection returned")}>
          <ul>
            {replays.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-2.5">
                <b className="figures w-14 font-bold">{r.token}</b>
                <span className="min-w-0 flex-[1_1_220px]">
                  {r.provider ?? "—"} · <span className="figures">{time(r.occurred_at)}</span>
                  <span className="block text-small text-ink-3">{r.reasons.length ? r.reasons.map((x) => t(OFFLINE_REASON[x] ?? "")).filter(Boolean).join(" · ") : "Nothing to check"}</span>
                </span>
                {r.reviewed ? (r.reasons.some((x) => x !== "day_over") ? <Badge tone="ok">Reviewed</Badge> : null) : canReview ? <ReviewButton id={r.id} /> : null}
              </li>
            ))}
            {moreReplays ? <li className="border-t border-line pt-2.5 text-small text-ink-3">{replays.some((r) => !r.reviewed) ? "Showing 100, those to review first. The others show here as these are reviewed." : "Showing the last 100."}</li> : null}
          </ul>
        </Panel>
      ) : null}

      <Panel title="Event log" meta="Newest first · last 50" bodyClassName="">
        <Table hideAction={correcting} head={["Event", "Time", t("{Token}"), t("{Counter}"), "By", "Detail", ...(correcting ? ["Correct"] : [])]} empty={d.events.length ? undefined : "Nothing has happened yet today."}>
          {d.events.map((e) => (
            <tr key={e.id}>
              <Td className="font-medium">{t(eventText(e.kind))}</Td>
              <Td mono>{seconds(e.at)}</Td>
              <Td mono className="font-bold">{e.token ?? "—"}</Td>
              <Td>{e.counter ?? "—"}</Td>
              <Td>{e.by ?? "—"}</Td>
              <Td>{[e.provider, e.undone ? "reverses an earlier action" : null].filter(Boolean).join(" · ")}</Td>
              {correcting ? <td className="r">{e.correctable ? <CorrectEvent id={e.id} what={[t(eventText(e.kind)), e.token, seconds(e.at)].filter(Boolean).join(" · ")} /> : null}</td> : null}
            </tr>
          ))}
        </Table>
      </Panel>
    </PageFrame>
  );
}
