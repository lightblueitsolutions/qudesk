import type { Metadata } from "next";
import Link from "next/link";
import { Kpi, KpiStrip } from "@/components/reports/kpi";
import { LiveRefresh } from "@/components/reports/live-refresh";
import { liveTopics } from "@/lib/reports/topics";
import { toAllowedPage } from "@/lib/nav/allowed";
import { PageFrame } from "@/components/shell/page-frame";
import { Badge, num, Panel, Table, Td } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { typicalNote } from "@/lib/derivations/calling";
import { canSeeReport } from "@/lib/permissions/reports";
import { formatCell } from "@/lib/reports/catalogue";
import { PROMPT_TEXT } from "@/lib/reports/prompts";
import { messageFor } from "@/lib/server/errors";
import { todaySummary, type TodayProvider } from "@/lib/reports/data";
import { formatTimeOf } from "@/lib/time/clock";
import { placeSuffix } from "@/lib/context/types";

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getShellContext();
  return { title: `Today${placeSuffix(ctx)}` };
}

/** Plain words for the discipline flag kinds (report 2). */
const FLAG_TEXT: Record<string, string> = {
  no_mobile: "No-mobile {booking_plural}", cap_override: "Cap overrides", undo: "Undos", out_of_order: "Calls out of turn",
  guard_override: "Guard overrides", correction: "Corrections", buffer_refused: "Same-day {booking_plural} refused by the buffer",
};

/** What a finish time rests on: "at 13 min each (target)". */
const pace = (p: TodayProvider) => `at ${formatCell("min", p.typical_min)} each (${typicalNote(p.typical_source)})`;
/** Within the time of the shift, or already done: a shift that has ended with nobody waiting is finished, not late. */
const paceBadge = (p: TodayProvider, now: string) =>
  p.waiting === 0 && !p.serving && p.ends_at <= now ? <Badge dot>Finished</Badge> : <Badge tone="ok" dot>On pace</Badge>;

/** Today (ux-spec 10.10, template C): the owner's remote summary, built for a phone. */
export default async function TodayPage() {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const can = (p: string) => ctx.user.isSuperAdmin || ctx.permissions.has(p);
  const loc = ctx.currentLocation;
  if (!loc || !can("reports.view")) toAllowedPage(ctx);
  const res = await todaySummary(loc.id);
  if (!res.ok) {
    return (
      <PageFrame ctx={ctx} crumb={loc.name} title="Today">
        <div className="qd-msg qd-msg--danger"><div className="qd-msg__body">{t(messageFor(res.code))}</div></div>
      </PageFrame>
    );
  }
  const d = res.data;
  const time = (iso: string) => formatTimeOf(iso, loc.timeZone, ctx.clock.timeFormat);
  const visitsDelta = d.visits - d.visits_last_week;
  const fullest = [...d.halls].sort((a, b) => b.now / (b.seats || 1) - a.now / (a.seats || 1))[0];
  const capDelta = d.capture_pct !== null && d.capture_pct_4w !== null ? d.capture_pct - d.capture_pct_4w : null;
  const maxBar = Math.max(1, ...d.hours.map((h) => Math.max(h.actual + h.others, h.expected ?? 0)));
  const hasOthers = d.hours.some((h) => h.others > 0);
  const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(new Date(`${d.date}T00:00:00Z`));

  return (
    <PageFrame ctx={ctx} crumb={loc.name} title="Today">
      <LiveRefresh topics={liveTopics(loc.id, d.halls)} />
      <KpiStrip>
        <Kpi label={t("{Visit_plural} today")} value={d.visits}
          context={`${visitsDelta >= 0 ? "+" : "−"}${Math.abs(visitsDelta)} vs last ${weekday}`} />
        <Kpi label="Waiting now" value={d.waiting} context={d.most_waiting ? `${d.most_waiting.n} for ${d.most_waiting.provider}` : undefined} />
        <Kpi label="Median wait" value={d.median_wait_min ?? "—"} unit={d.median_wait_min !== null ? "min" : undefined}
          context={d.p90_wait_min !== null ? `90th pct ${d.p90_wait_min} min · mean ${d.mean_wait_min} min` : undefined} />
        <Kpi label={fullest?.hall ? `${fullest.hall} now` : t("{Hall} now")} value={fullest ? `${fullest.now} / ${fullest.seats}` : "—"}
          context={fullest ? `${Math.round((100 * fullest.now) / (fullest.seats || 1))}% · peak ${fullest.peak}` : undefined} />
        <Kpi label={t("{Capture}")} value={d.capture_pct ?? "—"} unit={d.capture_pct !== null ? "%" : undefined}
          context={capDelta !== null ? `${capDelta >= 0 ? "+" : "−"}${Math.abs(capDelta).toFixed(1)} pts vs 4 wks` : undefined}
          tone={capDelta === null || capDelta === 0 ? undefined : capDelta > 0 ? "ok" : "bad"} />
        <Kpi label="Walked out" value={d.walked_out}
          context={d.walked_out_longest_min !== null ? `longest wait ${d.walked_out_longest_min} min` : undefined} />
      </KpiStrip>

      <div className="qd-split">
        <div className="flex flex-col gap-4">
          <Panel title={t("{Provider_plural} on {shift}")} bodyClassName="">
            <Table head={[t("{Provider}"), num("Served"), num("Waiting"), num("Median today"), num("30-day"), num("Target"), "Projected finish", "Status"]}
              empty={d.providers.length ? undefined : t("No {provider} is on a {shift} today.")}>
              {d.providers.map((p) => (
                <tr key={p.provider_id}>
                  <Td><b className="font-semibold">{p.provider}</b><span className="block text-caption text-ink-3">{p.counter ?? "—"}</span></Td>
                  <Td r>{p.served}</Td>
                  <Td r>{p.waiting}</Td>
                  <Td r>{formatCell("min", p.median_min)}</Td>
                  <Td r>{formatCell("min", p.median_30d_min)}</Td>
                  <Td r>{formatCell("min", p.target_min)}</Td>
                  <Td className={`figures ${p.over_minutes > 0 ? "text-bad" : ""}`}>{p.projected_finish ? time(p.projected_finish) : "—"}{p.projected_finish ? <span className="block text-caption text-ink-3">{pace(p)}</span> : null}</Td>
                  <Td nowrap>{p.over_minutes > 0 ? <Badge tone="bad" dot>Overrun {p.over_minutes} min</Badge> : paceBadge(p, d.now)}</Td>
                </tr>
              ))}
            </Table>
          </Panel>

          <Panel title="Check-ins per hour">
            <div className="qd-vbars">
              {d.hours.map((h) => (
                <div key={h.start} title={`${time(h.start)}: ${h.actual}${h.expected !== null ? ` (expected ${h.expected})` : ""}${h.others ? `, and ${h.others} others` : ""}`}>
                  <span className="qd-vbars__stack">
                    {h.others ? <i className="is-other" style={{ height: `${(100 * h.others) / maxBar}%` }} /> : null}
                    {h.actual ? <i style={{ height: `${(100 * h.actual) / maxBar}%` }} /> : null}
                  </span>
                  {h.expected !== null ? <i className="is-expected" style={{ height: `${(100 * h.expected) / maxBar}%` }} /> : null}
                </div>
              ))}
            </div>
            <div className="qd-vbars__names figures" aria-hidden>
              {d.hours.map((h, i) => <span key={h.start} className={d.hours.length > 12 && i % 2 ? "max-tablet:invisible" : undefined}>{time(h.start).replace(/:00.*$/, "")}</span>)}
            </div>
            <div className="qd-legend mt-2.5">
              <span><i className="bg-chart-1" />{hasOthers ? t("Came, {provider_plural} with a forecast") : "Actual"}</span>
              {hasOthers ? <span><i className="bg-chart-1/40" />Other check-ins</span> : null}
              <span><i className="is-expected" />Expected</span>
            </div>
          </Panel>

          <Panel title={t("{Capture} by {provider}, today")} bodyClassName="">
            <Table compare head={[t("{Provider}"), num("Served"), ...d.targets.map((x) => num(x.name)), num("Any onward")]} empty={d.onward.length ? undefined : "Nothing served yet today."}>
              {d.onward.map((o) => (
                <tr key={o.provider_id}>
                  <Td className="font-semibold">{o.provider}</Td>
                  <Td r>{o.served}</Td>
                  {d.targets.map((x) => <Td key={x.id} r>{formatCell("pct", o.targets[x.id]?.pct ?? 0)}</Td>)}
                  <Td r className="font-semibold">{formatCell("pct", o.any_pct)}</Td>
                </tr>
              ))}
            </Table>
          </Panel>
        </div>

        <div className="flex flex-col gap-4">
          <Panel title="Discipline flags today"
            actions={canSeeReport(can, "discipline") ? <Link href="/reports/discipline?period=today" className="qd-btn qd-btn--ghost qd-btn--sm">Report</Link> : undefined}>
            <ul>
              {d.flags.map((f) => {
                const top = Object.entries(f.kinds).sort((a, b) => b[1] - a[1])[0];
                const danger = top && (top[0] === "no_mobile" || top[0] === "guard_override");
                return (
                  <li key={f.user_id} className="flex items-start gap-3 border-t border-line py-2.25">
                    <Badge tone={danger ? "bad" : "warn"}><span className="figures">{f.n}</span></Badge>
                    <div className="min-w-0 flex-1">
                      <p><b className="font-semibold">{f.user}</b>{f.counter ? ` · ${f.counter}` : ""}</p>
                      <p className="text-small text-ink-3">{Object.entries(f.kinds).map(([k, n]) => `${t(FLAG_TEXT[k] ?? k)} ${n}`).join(" · ")}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
            {d.flags.length === 0 ? <p className="text-ink-3">No flags today.</p> : null}
          </Panel>
          <Panel title="Prompts raised" meta={`${d.prompts.length} today`}>
            <ul>
              {d.prompts.slice(0, 8).map((p, i) => (
                <li key={i} className="flex items-start gap-2.5 py-1.5">
                  <span className="figures w-17 shrink-0 text-small text-ink-3">{time(p.at)}</span>
                  <span>{t(PROMPT_TEXT[p.prompt] ?? p.prompt.replace(/_/g, " "))}</span>
                </li>
              ))}
              {d.prompts.length > 8 ? <li className="pt-1.5 text-small text-ink-3">{d.prompts.length - 8} earlier today.{canSeeReport(can, "transfers") ? <> <Link href="/reports/transfers?period=today" className="text-brand-text underline">Totals in the Transfers report</Link></> : null}</li> : null}
            </ul>
          </Panel>
        </div>
      </div>
    </PageFrame>
  );
}
