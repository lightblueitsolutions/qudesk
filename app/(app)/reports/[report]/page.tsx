import { getRegionalSettings } from "@/lib/server/regional";
import type { Metadata } from "next";
import { Info } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { LiveRefresh } from "@/components/reports/live-refresh";
import { ReportFilterBar } from "@/components/reports/report-filters";
import { ReportChart, ReportTable } from "@/components/reports/report-view";
import { toAllowedPage } from "@/lib/nav/allowed";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { PROMPT_TEXT } from "@/lib/reports/prompts";
import { familyOf } from "@/lib/reports/families";
import { columnsFor, reportById, rowsFor, type Row } from "@/lib/reports/catalogue";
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
  if (!ctx.currentLocation) toAllowedPage(ctx);
  if (!canSeeReport(can, def.id)) redirect("/reports");
  const f = parseFilters(await searchParams, def);
  const canCompare = can("reports.compare_locations");
  if (f.scope === "all" && !canCompare) f.scope = "current";
  const runParams = toRunParams(f, ctx.locations, ctx.currentLocation.id, { today: businessDate(new Date(), ctx.currentLocation.timeZone, ctx.currentLocation.dayStartHour), start: yearStartOf(ctx.organisation) });
  const [res, providers, regional] = await Promise.all([runReport(def.id, runParams), reportProviders(), getRegionalSettings()]);
  const grouped = runParams.group_by_location === true;
  const query = toQuery(f);
  const dateFormat = regional.dateFormat;

  const family = familyOf(def.id);
  const visible = family.reports.map(reportById).filter((r) => r !== undefined).filter((r) => canSeeReport(can, r.id));

  let body;
  if (!res.ok) {
    body = <div className="qd-msg qd-msg--danger" role="alert"><div className="qd-msg__body">{t(messageFor(res.code))}</div></div>;
  } else {
    const cols = columnsFor(def, res.data, { grouped, split: f.split });
    const rows: Row[] = rowsFor(def, res.data);
    const extra = def.id === "transfers" ? <TransferExtras t={t} data={res.data} /> : def.id === "source" ? <Scans t={t} data={res.data} locale={regional.numberLocale} />
      : def.id === "lead_time" ? <LeadSummary data={res.data} /> : null;
    const table = (
      <Panel title={t(def.title)} bodyClassName="">
        <ReportTable t={t} locale={regional.numberLocale} dateFormat={dateFormat} cols={cols} rows={rows} empty="Nothing to report for these filters." />
      </Panel>
    );
    const chart = <ReportChart t={t} chart={def.chart} rows={rows} cols={cols} grouped={grouped} dateFormat={dateFormat} />;
    body = (
      <>
        {res.data.updating ? <Updating days={res.data.updating} /> : null}
        {def.id === "forecast" ? <Since since={res.data.since as string | null} from={res.data.from} dateFormat={dateFormat} /> : null}
        {def.chart.kind === "heatmap" ? <>{chart}{table}</> : <div className="qd-split">{table}{chart}</div>}
        {extra}
        <div className="qd-msg border-line bg-surface text-ink shadow-card"><Info size={16} aria-hidden /><div className="qd-msg__body"><b>How it is counted.</b> {t(def.note)}</div></div>
      </>
    );
  }

  return (
    <PageFrame ctx={ctx} crumb={`Reports · ${t(family.title)}`} title={t(def.title)}>
      <nav aria-label="Reports" className="qd-tabs">
        {visible.map((r) => <Link key={r.id} href={`/reports/${r.id}?${query}`} aria-current={r.id === def.id ? "page" : undefined}>{t(r.title)}</Link>)}
      </nav>
      <ReportFilterBar action={`/reports/${def.id}`} f={f}
        text={{
          location: t("{Location}"), allLocations: t("All {location_plural}"), provider: t("{Provider}"),
          allProviders: t("All {provider_plural}"), group: t("Group by {location}"),
        }}
        locations={ctx.locations} currentId={ctx.currentLocation.id} providers={providers} canCompare={canCompare} splits={def.splits} without={def.without}
        range={res.ok ? <><span className="figures">{formatPlainDate(res.data.from, dateFormat)}</span> to <span className="figures">{formatPlainDate(res.data.to, dateFormat)}</span></> : "No figures"}
        exportHref={canExportReport(can, def.id) && res.ok ? `/api/reports/export?report=${def.id}&${query}` : null} />
      {body}
    </PageFrame>
  );
}

/** A corrected day keeps its old figures until it is counted again (D-0324). The page reads again by itself while it waits. */
function Updating({ days }: { days: number }) {
  return (
    <div role="status">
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
    <p className="text-small text-ink-3">
      {since ? <>Compared from <span className="figures">{formatPlainDate(since, dateFormat)}</span>: before that day no forecast by the hour was kept.</> : "No forecast by the hour has been kept yet. The first one is written on the next working day."}
    </p>
  );
}

function Scans({ t, data, locale }: { t: ReturnType<typeof createT>; data: Record<string, unknown>; locale: string }) {
  const scans = data.scans as Row[] | undefined;
  if (!scans) return null;
  return (
    <Panel title="Scans of the printed check-in code" bodyClassName="">
      <ReportTable t={t} rows={scans} locale={locale} empty="No scans." cols={[{ key: "location", label: "{Location}", kind: "text" }, { key: "scans", label: "Scans", kind: "int" }]} />
    </Panel>
  );
}

function TransferExtras({ t, data }: { t: ReturnType<typeof createT>; data: Record<string, unknown> }) {
  const byUser = (data.by_user as Row[] | undefined) ?? [];
  const prompts = data.prompts as Row[] | null | undefined;
  return (
    <div className="grid gap-4 tablet:grid-cols-2">
      <Panel title={t("Guard warnings overridden, by {user}")} bodyClassName="">
        <ReportTable t={t} rows={byUser} empty="No transfers."
          cols={[{ key: "user", label: "{User}", kind: "text" }, { key: "transfers", label: "Transfers", kind: "int" }, { key: "guard_overridden", label: "Overridden", kind: "int" }]} />
      </Panel>
      <Panel title="Suggestions on screen" bodyClassName="">
        {prompts ? (
          <ReportTable t={t} rows={prompts.map((p) => ({ ...p, prompt: t(PROMPT_TEXT[String(p.prompt)] ?? String(p.prompt).replace(/_/g, " ")) }))} empty="No suggestions in this period."
            cols={[{ key: "prompt", label: "Suggestion", kind: "text" }, { key: "offered", label: "Shown", kind: "int" }, { key: "taken", label: "Followed", kind: "int" }]} />
        ) : <p className="px-4 pb-4 text-ink-3">{t("A suggestion belongs to a whole {hall}, not to one {provider}. Choose all {provider_plural} to see them.")}</p>}
      </Panel>
    </div>
  );
}

function LeadSummary({ data }: { data: Record<string, unknown> }) {
  const all = (data.summary as Row[] | undefined) ?? [];
  if (!all.length) return null;
  return (
    <ul className="text-small text-ink-3">
      {all.map((s) => (
        <li key={String(s.location_id)}>
          {s.location ? `${String(s.location)}: median` : "Median"} lead time <span className="figures text-ink">{String(s.median_hours)} h</span> · mean <span className="figures">{String(s.mean_hours)} h</span>
        </li>
      ))}
    </ul>
  );
}
