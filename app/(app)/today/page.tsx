import type { Metadata } from "next";
import Link from "next/link";
import { Kpi, KpiStrip } from "@/components/reports/kpi";
import { LiveRefresh } from "@/components/reports/live-refresh";
import { liveTopics } from "@/lib/reports/topics";
import { Forbidden } from "@/components/shell/forbidden";
import { PageFrame } from "@/components/shell/page-frame";
import { Badge, Panel } from "@/components/ui/panel";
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
  p.waiting === 0 && !p.serving && p.ends_at <= now ? <Badge>Finished</Badge> : <Badge tone="ok">On pace</Badge>;

/** Today (ux-spec 10.10, template C): the owner's remote summary, built for a phone. */
export default async function TodayPage() {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const can = (p: string) => ctx.user.isSuperAdmin || ctx.permissions.has(p);
  const loc = ctx.currentLocation;
  if (!loc || !can("reports.view")) return <PageFrame ctx={ctx} crumb="" title="Today"><Forbidden ctx={ctx} /></PageFrame>;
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

      <div className="grid gap-4 mid:grid-cols-12">
        <Panel className="mid:col-span-8" title={t("{Provider_plural} on {shift}")} bodyClassName="">
          <div className="hidden overflow-x-auto tablet:block" tabIndex={0}>
            <table className="w-full border-collapse text-table">
              <thead>
                <tr className="h-10 bg-sunken text-left text-caption font-medium text-ink-3">
                  <th className="px-3.5">{t("{Provider}")}</th><th className="px-3.5">{t("{Counter}")}</th>
                  <th className="px-3.5 text-right">Served</th><th className="px-3.5 text-right">Waiting</th>
                  <th className="px-3.5 text-right">Median today</th><th className="px-3.5 text-right">30-day</th>
                  <th className="px-3.5 text-right">Target</th><th className="px-3.5 text-right">Projected finish</th><th className="px-3.5">Status</th>
                </tr>
              </thead>
              <tbody>
                {d.providers.map((p) => (
                  <tr key={p.provider_id} className="border-b border-line">
                    <td className="h-11.5 px-3.5 font-semibold">{p.provider}</td>
                    <td className="px-3.5 text-ink-2">{p.counter ?? "—"}</td>
                    <td className="figures px-3.5 text-right">{p.served}</td>
                    <td className="figures px-3.5 text-right">{p.waiting}</td>
                    <td className="figures px-3.5 text-right">{formatCell("min", p.median_min)}</td>
                    <td className="figures px-3.5 text-right">{formatCell("min", p.median_30d_min)}</td>
                    <td className="figures px-3.5 text-right">{formatCell("min", p.target_min)}</td>
                    <td className={`figures px-3.5 text-right ${p.over_minutes > 0 ? "text-bad" : ""}`}>{p.projected_finish ? time(p.projected_finish) : "—"}{p.projected_finish ? <span className="block text-caption text-ink-3">{pace(p)}</span> : null}</td>
                    <td className="px-3.5">{p.over_minutes > 0 ? <Badge tone="warn">Overrun {p.over_minutes} min</Badge> : paceBadge(p, d.now)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col tablet:hidden">
            {d.providers.map((p) => (
              <li key={p.provider_id} className="flex flex-col gap-1 border-b border-line p-3">
                <div className="flex items-center gap-2">
                  <span className="flex-1 font-semibold">{p.provider}</span>
                  {p.over_minutes > 0 ? <Badge tone="warn">Overrun {p.over_minutes} min</Badge> : paceBadge(p, d.now)}
                </div>
                <span className="figures text-caption text-ink-3">
                  {p.served} served · {p.waiting} waiting · median {formatCell("min", p.median_min)}{p.projected_finish ? ` · finish ${time(p.projected_finish)} (${pace(p)})` : ""}
                </span>
              </li>
            ))}
          </ul>
          {d.providers.length === 0 ? <p className="p-6 text-center text-table text-ink-3">{t("No {provider} is on a {shift} today.")}</p> : null}

          <div className="border-t border-line p-4">
            <div className="mb-3 flex items-center gap-3">
              <h3 className="flex-1 text-h3 font-semibold">Check-ins per hour</h3>
              <span className="flex items-center gap-1.5 text-caption text-ink-3"><span className="size-2.5 bg-chart-1" />{hasOthers ? t("Came, {provider_plural} with a forecast") : "Actual"}</span>
              {hasOthers ? <span className="flex items-center gap-1.5 text-caption text-ink-3"><span className="size-2.5 bg-chart-1/40" />Other check-ins</span> : null}
              <span className="flex items-center gap-1.5 text-caption text-ink-3"><span className="size-2.5 border border-dashed border-ink-3" />Expected</span>
            </div>
            <div className="flex h-32 items-end gap-1 overflow-x-auto border-b border-line">
              {d.hours.map((h) => (
                <div key={h.start} className="relative flex h-full w-9 shrink-0 flex-col justify-end" title={`${time(h.start)}: ${h.actual}${h.expected !== null ? ` (expected ${h.expected})` : ""}${h.others ? `, and ${h.others} others` : ""}`}>
                  {h.expected !== null ? <div className="absolute bottom-0 w-full border border-dashed border-ink-3" style={{ height: `${(100 * h.expected) / maxBar}%` }} /> : null}
                  <div className="relative w-full bg-chart-1/40" style={{ height: `${(100 * h.others) / maxBar}%` }} />
                  <div className="relative w-full bg-chart-1" style={{ height: `${(100 * h.actual) / maxBar}%` }} />
                </div>
              ))}
            </div>
            <div className="mt-1 flex gap-1 overflow-hidden">
              {d.hours.map((h) => (
                <span key={h.start} className="figures w-9 shrink-0 text-center text-caption text-ink-3">{time(h.start).replace(/:00.*$/, "")}</span>
              ))}
            </div>
          </div>
        </Panel>

        <Panel className="mid:col-span-4" title="Discipline flags today" bodyClassName=""
          actions={canSeeReport(can, "discipline") ? <Link href="/reports/discipline?period=today" className="qd-btn qd-btn--ghost qd-btn--sm">Report</Link> : undefined}>
          <ul>
            {d.flags.map((f) => {
              const top = Object.entries(f.kinds).sort((a, b) => b[1] - a[1])[0];
              const danger = top && (top[0] === "no_mobile" || top[0] === "guard_override");
              return (
                <li key={f.user_id} className="flex items-center gap-3 border-b border-line px-4 py-2.5">
                  <Badge tone={danger ? "bad" : "warn"}>{f.n}</Badge>
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-table"><span className="font-semibold">{f.user}</span>{f.counter ? ` · ${f.counter}` : ""}</span>
                    <span className="truncate text-caption text-ink-3">
                      {Object.entries(f.kinds).map(([k, n]) => `${t(FLAG_TEXT[k] ?? k)} ${n}`).join(" · ")}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          {d.flags.length === 0 ? <p className="p-4 text-table text-ink-3">No flags today.</p> : null}
          <div className="flex items-center border-y border-line bg-sunken px-4 py-2">
            <h3 className="flex-1 text-caption font-medium text-ink-3">Prompts raised</h3>
            <span className="text-caption text-ink-3">{d.prompts.length} today</span>
          </div>
          <ul>
            {d.prompts.slice(0, 8).map((p, i) => (
              <li key={i} className="flex gap-3 border-b border-line px-4 py-2 text-table">
                <span className="figures text-ink-3">{time(p.at)}</span>
                <span className="truncate">{t(PROMPT_TEXT[p.prompt] ?? p.prompt.replace(/_/g, " "))}</span>
              </li>
            ))}
            {d.prompts.length > 8 ? <li className="px-4 py-2 text-caption text-ink-3">{d.prompts.length - 8} earlier today.{canSeeReport(can, "transfers") ? <> <Link href="/reports/transfers?period=today" className="text-brand underline">Totals in the Transfers report</Link></> : null}</li> : null}
          </ul>
        </Panel>

        <Panel className="mid:col-span-12" title={t("{Capture} by {provider}, today")} bodyClassName="">
          <div className="overflow-x-auto" tabIndex={0}>
            <table className="w-full border-collapse text-table">
              <thead>
                <tr className="h-10 bg-sunken text-left text-caption font-medium text-ink-3">
                  <th className="sticky left-0 bg-sunken px-3.5">{t("{Provider}")}</th><th className="px-3.5 text-right">Served</th>
                  {d.targets.map((x) => <th key={x.id} className="px-3.5 text-right">{x.name}</th>)}
                  <th className="px-3.5 text-right">Any onward</th>
                </tr>
              </thead>
              <tbody>
                {d.onward.map((o) => (
                  <tr key={o.provider_id} className="border-b border-line">
                    <td className="sticky left-0 h-11.5 bg-surface px-3.5 font-semibold">{o.provider}</td>
                    <td className="figures px-3.5 text-right">{o.served}</td>
                    {d.targets.map((x) => <td key={x.id} className="figures px-3.5 text-right">{formatCell("pct", o.targets[x.id]?.pct ?? 0)}</td>)}
                    <td className="figures px-3.5 text-right">{formatCell("pct", o.any_pct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.onward.length === 0 ? <p className="p-6 text-center text-table text-ink-3">Nothing served yet today.</p> : null}
          </div>
        </Panel>
      </div>
    </PageFrame>
  );
}
