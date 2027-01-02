import type { T } from "@/lib/labels/format";
import type { DateFormat } from "@/lib/time/clock";
import { cellText, columnMedians, formatCell, rowNameKeys, type ChartDef, type Column, type Row } from "@/lib/reports/catalogue";

const NUMERIC = new Set(["int", "num", "min", "pct", "pts", "drift", "hours"]);

/** A report's main table (ux-spec 6.14): numbers right-aligned in mono, totals row in bold. */
export function ReportTable({ t, cols, rows, empty, locale, dateFormat }: { t: T; cols: Column[]; rows: Row[]; empty: string; locale?: string; dateFormat?: DateFormat }) {
  const medians = columnMedians(cols, rows);
  return (
    <div className="max-h-[70vh] overflow-auto" tabIndex={0}>
      <table className="w-full border-collapse text-table">
        <thead className="sticky top-0 z-10">
          <tr className="h-10 bg-sunken text-caption font-medium text-ink-3">
            {cols.map((c, i) => (
              <th key={c.key} scope="col"
                className={`whitespace-nowrap border-b border-line px-3.5 ${NUMERIC.has(c.kind) ? "text-right" : "text-left"} ${i === 0 ? "sticky left-0 bg-sunken" : ""}`}>
                {t(c.label)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={ri} className={r.total ? "bg-sunken font-semibold" : "hover:bg-hover"}>
              {cols.map((c, i) => {
                const v = r[c.key];
                const text = c.kind === "text" && r.total && typeof v === "string" ? t(v) : cellText(c, r, locale, dateFormat);
                const high = c.flagHigh && medians.has(c.key) && Number(v) > medians.get(c.key)!;
                return (
                  <td key={c.key} title={text}
                    className={`h-11.5 max-w-64 truncate border-b border-line px-3.5 ${NUMERIC.has(c.kind) ? "figures text-right" : ""} ${high ? "text-bad" : ""} ${i === 0 ? "sticky left-0 bg-surface font-semibold" : ""}`}>
                    {text}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 ? <div className="flex h-30 items-center justify-center text-table text-ink-3">{empty}</div> : null}
    </div>
  );
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** Light to full; the figure on each is readable in both themes (WCAG AA). */
const HEAT = ["bg-brand/0 text-ink-2", "bg-brand/10 text-ink-2", "bg-brand/20 text-ink", "bg-brand/40 text-ink", "bg-brand/60 text-ink", "bg-brand text-on-chart-1"];

/** Charts (ux-spec 6.30): flat bars, a 100% stacked bar per row, or the weekday × hour heat map. */
export function ReportChart({ t, chart, rows, cols, grouped, dateFormat }: { t: T; chart: ChartDef; rows: Row[]; cols: Column[]; grouped: boolean; dateFormat?: DateFormat }) {
  // A bar is named after everything that makes its row: branch, the chart's own name, and the day, weekday or hour of a split.
  const cell = (r: Row, key: string) => formatCell(cols.find((c) => c.key === key)?.kind ?? "text", r[key], undefined, dateFormat);
  const name = (r: Row, key: string) => {
    return rowNameKeys(cols, key, grouped).map((k) => cell(r, k)).join(" · ") || "All";
  };
  if (chart.kind === "heatmap") {
    const counts = new Map<string, number>();
    for (const r of rows) counts.set(`${r.weekday}:${r.hour}`, (counts.get(`${r.weekday}:${r.hour}`) ?? 0) + Number(r.n));
    const hours = rows.length ? [...new Set(rows.map((r) => Number(r.hour)))].sort((a, b) => a - b) : [];
    const from = hours.length ? Math.min(...hours) : 8;
    const to = hours.length ? Math.max(...hours) : 18;
    const span = Array.from({ length: to - from + 1 }, (_, i) => from + i);
    const values = [...counts.values()].sort((a, b) => a - b);
    const step = (n: number) => {
      if (!n) return 0;
      const rank = values.findIndex((x) => x >= n) / Math.max(1, values.length);
      return Math.min(5, 1 + Math.floor(rank * 5));
    };
    return (
      <figure className="flex flex-col gap-2">
        <figcaption className="text-h3 font-semibold">{t(chart.title)}</figcaption>
        <div className="overflow-x-auto">
          <table className="border-collapse text-caption">
            <thead>
              <tr><th />{span.map((h) => <th key={h} className="figures w-9 px-0.5 font-normal text-ink-3">{String(h).padStart(2, "0")}</th>)}</tr>
            </thead>
            <tbody>
              {WEEKDAYS.map((d, i) => (
                <tr key={d}>
                  <th scope="row" className="pr-2 text-left font-normal text-ink-3">{d}</th>
                  {span.map((h) => {
                    const n = counts.get(`${i + 1}:${h}`) ?? 0;
                    const s = step(n);
                    return <td key={h} className={`figures h-7 border border-surface text-center ${HEAT[s]}`}>{n || ""}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </figure>
    );
  }
  if (chart.kind === "stacked") {
    const COLOURS = ["bg-chart-1 text-on-chart-1", "bg-chart-2 text-on-chart-2", "bg-chart-3 text-on-chart-3", "bg-chart-4 text-on-chart-4", "bg-ink-3 text-surface"];
    return (
      <figure className="flex flex-col gap-2">
        <figcaption className="flex flex-wrap items-center gap-3">
          <span className="text-h3 font-semibold">{t(chart.title)}</span>
          <span className="flex-1" />
          {chart.parts.map((p, i) => (
            <span key={p.key} className="flex items-center gap-1.5 text-caption text-ink-3"><span className={`size-2.5 ${COLOURS[i]}`} />{t(p.label)}</span>
          ))}
        </figcaption>
        {rows.map((r, ri) => {
          const total = chart.parts.reduce((a, p) => a + Number(r[p.key] ?? 0), 0);
          return (
            <div key={ri} className="flex items-center gap-3">
              <span className="w-40 shrink-0 truncate text-table">{name(r, chart.label)}</span>
              <div className="flex h-6 flex-1 overflow-hidden bg-sunken">
                {total > 0 && chart.parts.map((p, i) => {
                  const pct = (100 * Number(r[p.key] ?? 0)) / total;
                  return pct > 0 ? (
                    <div key={p.key} className={`figures flex items-center justify-center overflow-hidden text-caption ${COLOURS[i]}`} style={{ width: `${pct}%` }}
                      title={`${t(p.label)} ${pct.toFixed(0)}%`}>{pct >= 9 ? `${pct.toFixed(0)}%` : ""}</div>
                  ) : null;
                })}
              </div>
            </div>
          );
        })}
      </figure>
    );
  }
  const vals = rows.map((r) => Number(r[chart.value])).filter(Number.isFinite);
  const max = Math.max(1, ...vals.map(Math.abs));
  const all = rows.filter((r) => r[chart.value] !== null && Number.isFinite(Number(r[chart.value])) && !r.total);
  const shown = all.slice(0, 20);
  return (
    <figure className="flex flex-col gap-2">
      <figcaption className="text-h3 font-semibold">{t(chart.title)}</figcaption>
      {shown.map((r, i) => {
        const v = Number(r[chart.value]);
        return (
          <div key={i} className="flex items-center gap-3">
            <span className="w-40 shrink-0 truncate text-table" title={name(r, chart.label)}>{name(r, chart.label)}</span>
            <div className="h-5 flex-1 border-l border-line">
              <div className={`h-full ${v < 0 ? "bg-chart-2" : "bg-chart-1"}`} style={{ width: `${(100 * Math.abs(v)) / max}%` }} />
            </div>
            <span className="figures w-20 shrink-0 text-right text-caption text-ink-2">{formatCell(chart.unit, v)}</span>
          </div>
        );
      })}
      {all.length > shown.length ? <p className="text-caption text-ink-3">The first {shown.length} of {all.length} rows. The table has them all.</p> : null}
    </figure>
  );
}
