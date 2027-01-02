import { redirect } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { chooseLocationAction } from "@/lib/admin/actions";
import { Kpi, KpiStrip } from "@/components/reports/kpi";
import { PageFrame } from "@/components/shell/page-frame";
import { toAllowedPage } from "@/lib/nav/allowed";
import { Badge, num, Panel, Table, Td } from "@/components/ui/panel";
import { HBars } from "@/components/reports/bars";
import { getShellContext } from "@/lib/context/shell";
import type { ShellLocation } from "@/lib/context/types";
import { placeSuffix } from "@/lib/context/types";
import {
  benchmarks, CENTRAL_PERIODS, centralInsights, centralTotals, flagsPer100, MIN_WAITS, parseCentralPeriod, toneVs, walkedOutPct,
  workspaceMatrix, type CentralLocation, type Insight, type Tone,
} from "@/lib/derivations/central";
import { createT, type T } from "@/lib/labels/format";
import { formatCell } from "@/lib/reports/catalogue";
import { messageFor } from "@/lib/server/errors";
import { centralDashboard } from "@/lib/reports/data";
import { formatPlainDate, type DateFormat } from "@/lib/time/clock";

const CENTRAL_TITLE = "Central dashboard";

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getShellContext();
  return { title: `${CENTRAL_TITLE}${placeSuffix(ctx)}` };
}

const TONE_TEXT: Record<Tone, string> = { ok: "text-ok", warn: "text-warn", bad: "text-bad" };
const TONE_DOT: Record<Tone, string> = { ok: "bg-ok", warn: "bg-fill-amber", bad: "bg-bad" };
const TYPE_TEXT: Record<string, string> = {
  front_desk: "{Counter_type.front_desk}", service: "{Counter_type.service}", touchpoint: "{Counter_type.touchpoint}", pipeline: "{Counter_type.pipeline}",
};
const signed = (n: number, unit = "") => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${Math.abs(Math.round(n * 10) / 10)}${unit}`;

/** Chooses a location, then opens one of its pages (Today by default). */
function OpenAt({ id, next = "/today", label = "Open", className = "qd-btn qd-btn--ghost qd-btn--sm" }: {
  id: string; next?: string; label?: string; className?: string;
}) {
  return (
    <form action={chooseLocationAction}>
      <input type="hidden" name="location_id" value={id} />
      <input type="hidden" name="next" value={next} />
      <button type="submit" className={className}>{label}</button>
    </form>
  );
}

function Dot({ tone }: { tone: Tone | null }) {
  return tone ? <span aria-hidden className={`inline-block size-2 shrink-0 rounded-full ${TONE_DOT[tone]}`} /> : <span aria-hidden className="inline-block size-2 shrink-0" />;
}

/**
 * Central dashboard (D-0230, replaces "All {location_plural}", ux-spec 10.0): every location
 * the user can see, compared on one period against the organisation median and against its
 * own previous period, with the outliers written out as plain sentences. A fixed item at the
 * foot of the menu, above Settings, for anyone who sees two or more locations.
 */
export default async function CentralDashboardPage({ searchParams }: PageProps<"/all">) {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const title = CENTRAL_TITLE;
  // With one location there is nothing to compare (D-0329).
  if (ctx.locations.length < 2) {
    if (ctx.user.isSuperAdmin) redirect("/today");
    toAllowedPage(ctx);
  }
  const crumb = `${ctx.organisation.name} · ${ctx.locations.length} ${t.word("location", ctx.locations.length !== 1).toLowerCase()}`;
  const period = parseCentralPeriod((await searchParams).period);
  const canReports = ctx.user.isSuperAdmin || ctx.permissions.has("reports.view");
  const canCompare = ctx.user.isSuperAdmin || ctx.permissions.has("reports.compare_locations");

  if (!canReports || !canCompare) return <PageFrame ctx={ctx} crumb={crumb} title={title}><PlainList ctx={ctx} t={t} /></PageFrame>;
  const res = await centralDashboard(period);
  if (!res.ok) {
    return (
      <PageFrame ctx={ctx} crumb={crumb} title={title}>
        <PeriodSwitch period={period} />
        <div className="qd-msg qd-msg--danger"><div className="qd-msg__body">{t(messageFor(res.code))}</div></div>
      </PageFrame>
    );
  }
  const data = res.data;
  const byId = new Map(ctx.locations.map((l) => [l.id, l]));
  const rows = data.locations.filter((l) => byId.has(l.location_id));
  const names = Object.fromEntries(ctx.locations.map((l) => [l.id, l.name]));
  const shortOf = (id: string) => byId.get(id)?.shortName ?? "";
  const b = benchmarks(rows);
  const tot = centralTotals(rows);
  const insights = centralInsights({ ...data, locations: rows }, names);
  const matrix = workspaceMatrix(rows);
  const prevWord = CENTRAL_PERIODS.find((p) => p.id === period)!.prev;
  const most = (f: (l: CentralLocation) => number) => [...rows].sort((x, y) => f(y) - f(x))[0];
  const mostWaiting = most((l) => l.waiting_now);
  const mostWalked = most((l) => l.walked_out);
  const mostFlags = most((l) => l.flags);
  const bestWait = rows.filter((l) => l.waits >= MIN_WAITS && l.wait_median_min !== null).sort((x, y) => x.wait_median_min! - y.wait_median_min!)[0];
  const capDelta = tot.capture !== null && tot.capturePrev !== null ? tot.capture - tot.capturePrev : null;
  const maxWait = Math.max(1, ...rows.map((l) => l.wait_median_min ?? 0));
  const periodText = CENTRAL_PERIODS.find((p) => p.id === period)!.label.toLowerCase();

  return (
    <PageFrame ctx={ctx} crumb={crumb} title={title}>
      <div className="flex flex-wrap items-center justify-end gap-3">
        <p className="hidden min-w-0 flex-1 text-ink-3 tablet:block">
          {t("{n} {location_plural} side by side", { n: rows.length })} · {CENTRAL_PERIODS.find((p) => p.id === period)!.label.toLowerCase()}, {t("compared with the {organisation} median and the", {})} {prevWord}
        </p>
        <PeriodSwitch period={period} />
      </div>
      <KpiStrip>
        <Kpi label={t("{Visit_plural}")} value={tot.visits}
          context={period === "today" ? t("across {n} {location_plural}", { n: rows.length }) : `${signed(tot.visits - tot.visitsPrev)} vs ${prevWord}`} />
        <Kpi label="Waiting now" value={tot.waitingNow}
          context={mostWaiting && mostWaiting.waiting_now > 0 ? `most at ${shortOf(mostWaiting.location_id)} (${mostWaiting.waiting_now})` : undefined} />
        <Kpi label="Median wait" value={b.wait ?? "—"} unit={b.wait !== null ? "min" : undefined}
          context={bestWait ? `best ${shortOf(bestWait.location_id)} ${bestWait.wait_median_min} min` : undefined} />
        <Kpi label="Walked out" value={tot.walkedOut}
          context={mostWalked && mostWalked.walked_out > 0 ? `most at ${shortOf(mostWalked.location_id)} (${mostWalked.walked_out})` : undefined} />
        <Kpi label={t("{Capture}")} value={tot.capture ?? "—"} unit={tot.capture !== null ? "%" : undefined}
          context={capDelta !== null ? `${signed(capDelta, " pts")} vs ${prevWord}` : undefined}
          tone={capDelta === null || capDelta === 0 ? undefined : capDelta > 0 ? "ok" : "bad"} />
        <Kpi label="Discipline flags" value={tot.flags}
          context={mostFlags && mostFlags.flags > 0 ? `most at ${shortOf(mostFlags.location_id)} (${mostFlags.flags})` : undefined} />
      </KpiStrip>

      <div className="qd-split">
        <Panel title="Needs attention" meta={`Each ${t.word("location").toLowerCase()} against the ${t.word("organisation").toLowerCase()} median and its own ${prevWord}`}>
          <InsightList insights={insights} t={t} names={names} />
        </Panel>
        <Panel title={`Median wait, ${periodText}`} meta={b.wait !== null ? t("{Organisation} median {n} min · mean beside it", { n: b.wait }) : undefined}>
          <HBars max={maxWait} line={b.wait} rows={[...rows].sort((x, y) => (y.wait_median_min ?? -1) - (x.wait_median_min ?? -1)).map((l) => ({
            key: l.location_id, label: shortOf(l.location_id), value: l.wait_median_min ?? 0,
            text: l.wait_median_min !== null ? `${l.wait_median_min} / ${l.wait_mean_min}` : "—",
            high: toneVs(l.waits >= MIN_WAITS ? l.wait_median_min : null, b.wait) === "bad",
          }))} />
          {period !== "today" ? <Trend rows={rows} shortOf={shortOf} dateFormat={ctx.clock.dateFormat} /> : null}
          <p className="mt-2 text-small text-ink-3">
            {t("Bar: median wait. Line: the {organisation} median. Red: more than 25% over it. Figures: median / mean.")}
          </p>
        </Panel>
      </div>

      <Panel title={t("{Location_plural} compared")}
        meta={`${CENTRAL_PERIODS.find((p) => p.id === period)!.label} · change against the ${prevWord} · colour against the ${t.word("organisation").toLowerCase()} median`} bodyClassName="">
        <CompareTable rows={rows} byId={byId} t={t} b={b} period={period} />
      </Panel>

      <Panel title={t("Median wait by {counter}, {period}", { period: periodText })}
        meta={t("{Counter_plural} with the same name at different {location_plural} form one row")} bodyClassName="">
        <Matrix matrix={matrix} rows={rows} shortOf={shortOf} t={t} />
      </Panel>
    </PageFrame>
  );
}

function PeriodSwitch({ period }: { period: string }) {
  return (
    <nav aria-label="Period" className="qd-seg" data-testid="central-period">
      {CENTRAL_PERIODS.map((p) => (
        <Link key={p.id} href={p.id === "today" ? "/all" : `/all?period=${p.id}`} prefetch={false} aria-current={p.id === period ? "page" : undefined}>{p.label}</Link>
      ))}
    </nav>
  );
}

function InsightList({ insights, t, names }: { insights: Insight[]; t: T; names: Record<string, string> }) {
  if (!insights.length) {
    return <p className="text-ink-3">{t("Nothing stands out: every {location} is close to the {organisation} median.")}</p>;
  }
  const tone = { bad: "bad", warn: "warn", info: "info", ok: "ok" } as const;
  const word = { bad: "Act", warn: "Watch", info: "Note", ok: "Best" } as const;
  return (
    <ul data-testid="central-insights">
      {insights.slice(0, 12).map((i) => (
        <li key={i.id} className="flex items-start gap-3 border-t border-line py-2.5">
          <span className="w-14 shrink-0"><Badge tone={tone[i.tone]}>{word[i.tone]}</Badge></span>
          <p className="min-w-0 flex-1">
            {i.locationId ? <span className="font-semibold">{names[i.locationId]} · </span> : null}
            <span>{t(i.text, Object.fromEntries(Object.entries(i.values).map(([k, v]) => [k, typeof v === "string" && v.includes("{") ? t(v) : v])))}</span>
          </p>
          {i.locationId ? <OpenAt id={i.locationId} next={i.href} label="Look" /> : null}
        </li>
      ))}
      {insights.length > 12 ? <li className="border-t border-line pt-2.5 text-small text-ink-3">{insights.length - 12} more, less urgent: see the table below and the reports.</li> : null}
    </ul>
  );
}

function Trend({ rows, shortOf, dateFormat }: { rows: CentralLocation[]; shortOf: (id: string) => string; dateFormat: DateFormat }) {
  const max = Math.max(1, ...rows.flatMap((l) => l.daily.map((d) => d.wait_median_min ?? 0)));
  return (
    <div className="mt-3">
      <h3 className="mb-2 text-small font-normal text-ink-3">Median wait by day</h3>
      <ul className="flex flex-col gap-1.5">
        {rows.map((l) => (
          <li key={l.location_id} className="grid grid-cols-[6rem_minmax(0,1fr)] items-end gap-3">
            <span className="truncate text-small">{shortOf(l.location_id)}</span>
            <span className="flex h-6 items-end gap-px" aria-label={`Median wait by day at ${shortOf(l.location_id)}`}>
              {l.daily.map((d) => (
                <span key={d.date} title={`${formatPlainDate(d.date, dateFormat)}: ${d.wait_median_min ?? "—"} min, ${d.visits} visits`} // words-ok: tooltip on a figure
                  className={`min-w-0 flex-1 rounded-t-sm ${d.wait_median_min === null ? "bg-sunken" : "bg-chart-1"}`}
                  style={{ height: `${d.wait_median_min === null ? 8 : Math.max(8, (100 * d.wait_median_min) / max)}%` }} />
              ))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Cell({ tone, children, sub }: { tone?: Tone | null; children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <Td r>
      <span className={tone && tone !== "ok" ? `${TONE_TEXT[tone]} font-semibold` : undefined}>{children}</span>
      {sub ? <span className="block text-caption text-ink-3">{sub}</span> : null}
    </Td>
  );
}

function CompareTable({ rows, byId, t, b, period }: {
  rows: CentralLocation[]; byId: Map<string, ShellLocation>; t: T; b: ReturnType<typeof benchmarks>; period: string;
}) {
  const head = [t("{Location}"), ...[t("{Visit_plural}"), "Waiting now", "Median wait", "90th pct", t("{Service_time}"), "Walked out", t("{Capture}"), "Flags", t("{Counter_type.display_plural}")].map(num), "Open"];
  const sorted = [...rows].sort((x, y) => (byId.get(x.location_id)?.name ?? "").localeCompare(byId.get(y.location_id)?.name ?? ""));
  return (
    <>
      <Table compare hideAction head={head} testId="central-compare">
          {sorted.map((l) => {
            const loc = byId.get(l.location_id)!;
            const w = l.waits >= MIN_WAITS ? l.wait_median_min : null;
            const wo = walkedOutPct(l);
            const fl = flagsPer100(l);
            const capChange = l.capture_pct !== null && l.capture_pct_prev !== null ? l.capture_pct - l.capture_pct_prev : null;
            const waitChange = l.wait_median_min !== null && l.wait_median_prev_min !== null ? l.wait_median_min - l.wait_median_prev_min : null;
            return (
              <tr key={l.location_id}>
                <Td><b className="font-semibold">{loc.name}</b><span className="figures block text-caption text-ink-3">{loc.code}</span></Td>
                <Cell sub={period !== "today" && l.visits_prev ? `${signed(l.visits - l.visits_prev)}` : undefined}>{l.visits}</Cell>
                <Cell>{l.waiting_now}</Cell>
                <Cell tone={toneVs(w, b.wait)} sub={l.wait_mean_min !== null ? `mean ${l.wait_mean_min}${waitChange !== null ? ` · ${signed(waitChange)}` : ""}` : undefined}>
                  {formatCell("min", l.wait_median_min)}
                </Cell>
                <Cell>{formatCell("min", l.wait_p90_min)}</Cell>
                <Cell tone={toneVs(l.service_median_min, b.service)} sub={l.service_mean_min !== null ? `mean ${l.service_mean_min}` : undefined}>
                  {formatCell("min", l.service_median_min)}
                </Cell>
                <Cell tone={toneVs(wo, b.walkedOutPct)} sub={wo !== null ? `${wo}%` : undefined}>{l.walked_out}</Cell>
                <Cell tone={toneVs(l.served >= 10 ? l.capture_pct : null, b.capture, true)} sub={capChange !== null ? signed(capChange, " pts") : undefined}>
                  {formatCell("pct", l.capture_pct)}
                </Cell>
                <Cell tone={toneVs(fl, b.flagsPer100)} sub={fl !== null ? `${fl} per 100` : undefined}>{l.flags}</Cell>
                <Cell tone={l.tvs > l.tvs_online ? "bad" : null}>{l.tvs ? `${l.tvs_online} / ${l.tvs}` : "—"}</Cell>
                <td className="r"><OpenAt id={l.location_id} className="qd-btn qd-btn--secondary qd-btn--sm" /></td>
              </tr>
            );
          })}
      </Table>
      <p className="border-t border-line px-4 py-2.5 text-small text-ink-3">
        {t("Green: at or under the {organisation} median. Amber: up to 25% over. Red: more. A figure is compared only with at least 10 waits or 20 {visit_plural}. Small grey figures: mean, share or change.")}
      </p>
    </>
  );
}

function Matrix({ matrix, rows, shortOf, t }: {
  matrix: ReturnType<typeof workspaceMatrix>; rows: CentralLocation[]; shortOf: (id: string) => string; t: T;
}) {
  if (!matrix.length) return <p className="px-4 pb-4 text-ink-3">No calls in this period yet.</p>;
  return (
    <>
      <Table compare head={[t("{Counter}"), ...rows.map((l) => num(shortOf(l.location_id))), num("Gap")]} testId="central-matrix">
          {matrix.map((r) => (
            <tr key={r.key}>
              <Td><b className="font-semibold">{r.name}</b><span className="block text-caption text-ink-3">{t(TYPE_TEXT[r.type] ?? r.type)}</span></Td>
              {rows.map((l) => {
                const c = r.cells[l.location_id];
                if (!c) return <td key={l.location_id} className="r text-ink-3">{t("not at this {location}")}</td>;
                const tone = toneVs(c.n >= 5 ? c.median_min : null, r.org);
                return (
                  <td key={l.location_id} className="r">
                    <span className="inline-flex items-center gap-2">
                      <Dot tone={tone} />
                      <span className="figures">{formatCell("min", c.median_min)}</span>
                    </span>
                    <span className="figures block text-caption text-ink-3">mean {c.mean_min ?? "—"} · {c.n}</span>
                  </td>
                );
              })}
              <td className={`r ${r.gap !== null && r.gap >= 10 ? "font-semibold text-bad" : ""}`}>
                {r.gap !== null ? `${r.gap} min` : "—"}
              </td>
            </tr>
          ))}
      </Table>
      <p className="border-t border-line px-4 py-2.5 text-small text-ink-3">
        {t("Wait is check-in to first call at that {counter} (the Wait time report's measure). Dot: against the row's median. Small figures: mean and number of waits. Gap: longest minus shortest median; red at 10 min or more.")}
      </p>
    </>
  );
}

/** Without the report permissions: only the list of locations to open. */
function PlainList({ ctx, t }: { ctx: Awaited<ReturnType<typeof getShellContext>>; t: T }) {
  return (
    <Panel title={t("{Location_plural}")} meta={t("Side-by-side figures need the Compare {location_plural} permission.")}>
      <ul>
        {ctx.locations.map((l) => (
          <li key={l.id} className="flex items-center gap-3 border-t border-line py-2.5">
            <span className="figures w-16 text-ink-3">{l.code}</span>
            <span className="flex-1 font-semibold">{l.name}</span>
            <span className="text-caption text-ink-3">{l.timeZone}</span>
            <OpenAt id={l.id} />
          </li>
        ))}
      </ul>
    </Panel>
  );
}
