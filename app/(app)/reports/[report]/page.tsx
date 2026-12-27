import { getRegionalSettings } from "@/lib/server/regional";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LiveRefresh } from "@/components/reports/live-refresh";
import { ReportFilterBar } from "@/components/reports/report-filters";
import { ReportChart, ReportTable } from "@/components/reports/report-view";
import { Forbidden } from "@/components/shell/forbidden";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { PROMPT_TEXT } from "@/lib/reports/prompts";
import { columnsFor, REPORTS, reportById, rowsFor, type Row } from "@/lib/reports/catalogue";
import { yearStartOf } from "@/lib/regions/financial-year";
import { parseFilters, toQuery, toRunParams } from "@/lib/reports/params";
import { messageFor } from "@/lib/server/errors";
import { reportProviders, runReport } from "@/lib/reports/data";
import { placeSuffix } from "@/lib/context/types";
import { businessDate, formatPlainDate, type DateFormat } from "@/lib/time/clock";
import { canExportReport, canSeeReport } from "@/lib/permissions/reports";

export async function generateMetadata({ params }: PageProps<"/reports/[report]">): Promise<Metadata> {
  const ctx = await getShellContext();
  const def = reportById((await params).report);
  return { title: `${def ? createT(ctx.labels)(def.title) : "Reports"}${placeSuffix(ctx)}` };
}

/** Reports (ux-spec 10.14, template E): the 16 reports, filters, table, chart, export. Each report has its own view and export permission (D-0151). */
export default async function ReportPage({ params, searchParams }: PageProps<"/reports/[report]">) {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const can = (p: string) => ctx.user.isSuperAdmin || ctx.permissions.has(p);
  const def = reportById((await params).report);
  if (!def) notFound();
  if (!canSeeReport(can, def.id) || !ctx.currentLocation) {
    return <PageFrame ctx={ctx} crumb="" title="Reports"><Forbidden ctx={ctx} /></PageFrame>;
  }
  const f = parseFilters(await searchParams, def);
  const canCompare = can("reports.compare_locations");
  if (f.scope === "all" && !canCompare) f.scope = "current";
  const runParams = toRunParams(f, ctx.locations, ctx.currentLocation.id, { today: businessDate(new Date(), ctx.currentLocation.timeZone, ctx.currentLocation.dayStartHour), start: yearStartOf(ctx.organisation) });
  const [res, providers, regional] = await Promise.all([runReport(def.id, runParams), reportProviders(), getRegionalSettings()]);
  const grouped = runParams.group_by_location === true;
  const query = toQuery(f);
  const dateFormat = regional.dateFormat;

  const subNav = (
    <nav aria-label="Reports" className="flex flex-col gap-0.5 rounded-panel border border-line bg-surface p-1.5 narrow:w-60 narrow:shrink-0 narrow:self-start">
      {REPORTS.filter((r) => canSeeReport(can, r.id)).map((r) => (
        <div key={r.id}>
          <Link href={`/reports/${r.id}?${query}`} aria-current={r.id === def.id ? "page" : undefined}
            className={`flex h-10 items-center gap-2 rounded-sm px-2 text-table ${r.id === def.id ? "bg-brand-subtle font-medium text-brand-text" : "text-ink-2 hover:bg-hover"}`}>
            <span className="figures w-5 text-caption text-ink-3">{r.n}</span>
            <span className="truncate">{t(r.title)}</span>
          </Link>
          {r.n === 2 ? <hr className="my-1 border-line" /> : null}
        </div>
      ))}
    </nav>
  );

  let body;
  if (!res.ok) {
    body = <div className="p-4"><div className="qd-msg qd-msg--danger"><div className="qd-msg__body">{t(messageFor(res.code))}</div></div></div>;
  } else {
    const cols = columnsFor(def, res.data, { grouped, split: f.split });
    const rows: Row[] = rowsFor(def, res.data);
    const extra = def.id === "transfers" ? <TransferExtras t={t} data={res.data} /> : def.id === "source" ? <Scans t={t} data={res.data} locale={regional.numberLocale} />
      : def.id === "lead_time" ? <LeadSummary data={res.data} /> : null;
    body = (
      <div className="flex flex-col">
        <p className="border-b border-line px-4 py-2 text-caption text-ink-3">
          <span className="figures">{formatPlainDate(res.data.from, dateFormat)}</span> to <span className="figures">{formatPlainDate(res.data.to, dateFormat)}</span>
        </p>
        {res.data.updating ? <Updating days={res.data.updating} /> : null}
        {def.id === "forecast" ? <Since since={res.data.since as string | null} from={res.data.from} dateFormat={dateFormat} /> : null}
        {def.chart.kind !== "heatmap" ? <ReportTable t={t} locale={regional.numberLocale} dateFormat={dateFormat} cols={cols} rows={rows} empty="Nothing to report for these filters." /> : null}
        {extra}
        <div className="border-t border-line p-4">
          <ReportChart t={t} chart={def.chart} rows={rows} cols={cols} grouped={grouped} dateFormat={dateFormat} />
        </div>
        {def.chart.kind === "heatmap" ? <ReportTable t={t} locale={regional.numberLocale} dateFormat={dateFormat} cols={cols} rows={rows} empty="Nothing to report for these filters." /> : null}
        <p className="border-t border-line px-4 py-3 text-caption text-ink-3">{t(def.note)}</p>
      </div>
    );
  }

  return (
    <PageFrame ctx={ctx} crumb="Reports" title={t(def.title)}>
      <div className="flex flex-1 flex-col gap-4 narrow:flex-row">
        {subNav}
        <Panel className="min-w-0 flex-1" title={`${def.n}. ${t(def.title)}`} bodyClassName=""
          actions={canExportReport(can, def.id) && res.ok ? (
            <a href={`/api/reports/export?report=${def.id}&${query}`} download className="qd-btn qd-btn--secondary qd-btn--sm">Export CSV</a>
          ) : null}>
          <ReportFilterBar action={`/reports/${def.id}`} f={f}
            text={{
              location: t("{Location}"), allLocations: t("All {location_plural}"), provider: t("{Provider}"),
              allProviders: t("All {provider_plural}"), group: t("Group by {location}"),
            }}
            locations={ctx.locations} currentId={ctx.currentLocation.id} providers={providers} canCompare={canCompare} splits={def.splits} without={def.without} />
          {body}
        </Panel>
      </div>
    </PageFrame>
  );
}

/** A corrected day keeps its old figures until it is counted again (D-0324). The page reads again by itself while it waits. */
function Updating({ days }: { days: number }) {
  return (
    <div className="border-b border-line p-3" role="status">
      <LiveRefresh topics={[]} />
      <div className="qd-msg qd-msg--info"><div className="qd-msg__body">
        Updating: {days === 1 ? "one day" : `${days} days`} of this period changed and {days === 1 ? "is" : "are"} being counted again. The new figures appear here by themselves, normally within a few minutes.
      </div></div>
    </div>
  );
}

/** Forecasts by the hour were not kept before this date, so earlier days cannot be compared. */
function Since({ since, from, dateFormat }: { since: string | null; from: string; dateFormat: DateFormat }) {
  if (since && since <= from) return null;
  return (
    <p className="border-b border-line px-4 py-2 text-caption text-ink-3">
      {since ? <>Compared from <span className="figures">{formatPlainDate(since, dateFormat)}</span>: before that day no forecast by the hour was kept.</> : "No forecast by the hour has been kept yet. The first one is written on the next working day."}
    </p>
  );
}

function Scans({ t, data, locale }: { t: ReturnType<typeof createT>; data: Record<string, unknown>; locale: string }) {
  const scans = data.scans as Row[] | undefined;
  if (!scans) return null;
  return (
    <div className="border-t border-line p-4">
      <h3 className="mb-2 text-h3 font-semibold">Scans of the printed check-in code</h3>
      <ReportTable t={t} rows={scans} locale={locale} empty="No scans." cols={[{ key: "location", label: "{Location}", kind: "text" }, { key: "scans", label: "Scans", kind: "int" }]} />
    </div>
  );
}

function TransferExtras({ t, data }: { t: ReturnType<typeof createT>; data: Record<string, unknown> }) {
  const byUser = (data.by_user as Row[] | undefined) ?? [];
  const prompts = data.prompts as Row[] | null | undefined;
  return (
    <div className="grid gap-4 border-t border-line p-4 tablet:grid-cols-2">
      <div>
        <h3 className="mb-2 text-h3 font-semibold">{t("Guard warnings overridden, by {user}")}</h3>
        <ReportTable t={t} rows={byUser} empty="No transfers."
          cols={[{ key: "user", label: "{User}", kind: "text" }, { key: "transfers", label: "Transfers", kind: "int" }, { key: "guard_overridden", label: "Overridden", kind: "int" }]} />
      </div>
      <div>
        <h3 className="mb-2 text-h3 font-semibold">Suggestions on screen</h3>
        {prompts ? (
          <ReportTable t={t} rows={prompts.map((p) => ({ ...p, prompt: t(PROMPT_TEXT[String(p.prompt)] ?? String(p.prompt).replace(/_/g, " ")) }))} empty="No suggestions in this period."
            cols={[{ key: "prompt", label: "Suggestion", kind: "text" }, { key: "offered", label: "Shown", kind: "int" }, { key: "taken", label: "Followed", kind: "int" }]} />
        ) : <p className="text-table text-ink-3">{t("A suggestion belongs to a whole {hall}, not to one {provider}. Choose all {provider_plural} to see them.")}</p>}
      </div>
    </div>
  );
}

function LeadSummary({ data }: { data: Record<string, unknown> }) {
  const all = (data.summary as Row[] | undefined) ?? [];
  if (!all.length) return null;
  return (
    <ul className="border-t border-line px-4 py-2 text-caption text-ink-3">
      {all.map((s) => (
        <li key={String(s.location_id)}>
          {s.location ? `${String(s.location)}: median` : "Median"} lead time <span className="figures text-ink">{String(s.median_hours)} h</span> · mean <span className="figures">{String(s.mean_hours)} h</span>
        </li>
      ))}
    </ul>
  );
}
