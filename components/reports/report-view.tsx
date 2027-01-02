import type { T } from "@/lib/labels/format";
import type { DateFormat } from "@/lib/time/clock";
import { Panel } from "@/components/ui/panel";
import { HBars } from "./bars";
import { cellText, columnMedians, formatCell, isTotalRow, rowNameKeys, type ChartDef, type Column, type Row } from "@/lib/reports/catalogue";

/** Said by an empty table and its chart alike. */
const NOTHING = "Nothing to report for these filters.";
const NUMERIC = new Set(["int", "num", "min", "pct", "pts", "drift", "hours"]);

/** A report's main table (ux-spec 6.14): numbers right-aligned, totals row in bold. On a phone it scrolls with the first column standing still. */
export function ReportTable({ t, cols, rows, empty, locale, dateFormat }: { t: T; cols: Column[]; rows: Row[]; empty: string; locale?: string; dateFormat?: DateFormat }) {
  const medians = columnMedians(cols, rows);
  return (
    <div className="relative max-h-[70vh] overflow-auto rounded-b-panel" tabIndex={0}>
      <table className="qd-tbl qd-tbl--cmp">
        <thead className="sticky top-0 z-10 bg-surface">
          <tr>
            {cols.map((c) => <th key={c.key} scope="col" className={NUMERIC.has(c.kind) ? "r" : undefined}>{t(c.label)}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={ri} className={isTotalRow(r) ? "bg-sunken font-semibold" : undefined}>
              {cols.map((c, i) => {
                const v = r[c.key];
                const text = c.kind === "text" && isTotalRow(r) && typeof v === "string" ? t(v) : cellText(c, r, locale, dateFormat);
                const high = c.flagHigh && medians.has(c.key) && Number(v) > medians.get(c.key)!;
                return (
                  <td key={c.key} title={text}
                    className={`max-w-64 truncate ${NUMERIC.has(c.kind) ? "r" : ""} ${high ? "font-semibold text-bad" : ""} ${i === 0 ? "font-medium" : ""}`}>
                    {text}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 ? <div className="px-5 py-9 text-center text-table text-ink-3">{empty}</div> : null}
    </div>
  );
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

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
      <Panel title={t(chart.title)}>
        <div className="overflow-x-auto" tabIndex={0}>
          <table className="qd-heat">
            <thead>
              <tr><td className="sr-only" />{span.map((h) => <th key={h} scope="col">{String(h).padStart(2, "0")}</th>)}</tr>
            </thead>
            <tbody>
              {WEEKDAYS.map((d, i) => (
                <tr key={d}>
                  <th scope="row">{d}</th>
                  {span.map((h) => {
                    const n = counts.get(`${i + 1}:${h}`) ?? 0;
                    return <td key={h} className={`qd-heat-${step(n)}`}>{n || ""}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="qd-heat__key" aria-hidden>Fewer {[1, 2, 3, 4, 5].map((x) => <i key={x} className={`qd-heat-${x}`} />)} More</p>
      </Panel>
    );
  }
  if (chart.kind === "stacked") {
    const COLOURS = ["bg-chart-1", "bg-chart-2", "bg-chart-3", "bg-chart-4", "bg-chart-5"];
    return (
      <Panel title={t(chart.title)}>
        <p className="qd-legend mb-2">{chart.parts.map((p, i) => <span key={p.key}><i className={COLOURS[i]} />{t(p.label)}</span>)}</p>
        {rows.length === 0 ? <p className="text-ink-3">{NOTHING}</p> : null}
        <div className="qd-hbars">
        {rows.map((r, ri) => {
          const total = chart.parts.reduce((a, p) => a + Number(r[p.key] ?? 0), 0);
          return (
            <div key={ri} className="qd-hbar">
              <span className="truncate" title={name(r, chart.label)}>{name(r, chart.label)}</span>
              <span className="qd-hbar__bar">
                {total > 0 && chart.parts.map((p, i) => {
                  const pct = (100 * Number(r[p.key] ?? 0)) / total;
                  return pct > 0 ? <i key={p.key} className={COLOURS[i]} style={{ width: `${pct}%` }} title={`${t(p.label)} ${pct.toFixed(0)}%`} /> : null;
                })}
              </span>
              <span className="qd-hbar__n">{total}</span>
              {total > 0 ? <span className="qd-hbar__parts">{chart.parts.filter((p) => Number(r[p.key] ?? 0) > 0).map((p) => <span key={p.key}>{t(p.label)} {((100 * Number(r[p.key])) / total).toFixed(0)}%</span>)}</span> : null}
            </div>
          );
        })}
        </div>
      </Panel>
    );
  }
  const vals = rows.map((r) => Number(r[chart.value])).filter(Number.isFinite);
  const max = Math.max(1, ...vals.map(Math.abs));
  const all = rows.filter((r) => r[chart.value] !== null && Number.isFinite(Number(r[chart.value])) && !isTotalRow(r));
  const shown = all.slice(0, 20);
  return (
    <Panel title={t(chart.title)}>
      {shown.length === 0 ? <p className="text-ink-3">{NOTHING}</p> : null}
      <HBars max={max} rows={shown.map((r, i) => {
        const v = Number(r[chart.value]);
        return { key: String(i), label: name(r, chart.label), value: v, text: formatCell(chart.unit, v) };
      })} />
      {all.length > shown.length ? <p className="mt-2 text-small text-ink-3">The first {shown.length} of {all.length} rows. The table has them all.</p> : null}
    </Panel>
  );
}
