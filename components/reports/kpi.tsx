import type { ReactNode } from "react";

/** KPI strip (ux-spec 6.15): equal cells, 6 on desktop, 3 under 1100 px, 2 on phones. No icons or colour fills. */
export function KpiStrip({ children }: { children: ReactNode }) {
  return (
    <section className="grid grid-cols-2 overflow-hidden rounded-panel border border-line bg-surface tablet:grid-cols-3 mid:grid-cols-6 [&>*]:border-b [&>*]:border-r [&>*]:border-line">
      {children}
    </section>
  );
}

export function Kpi({ label, value, unit, context, tone }: {
  label: string; value: ReactNode; unit?: string; context?: ReactNode; tone?: "ok" | "bad";
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 px-4.5 py-4">
      <span className="truncate text-caption text-ink-3">{label}</span>
      <span className="figures truncate text-fig-m font-semibold text-ink">
        {value}
        {unit ? <span className="ml-1 text-table font-medium text-ink-3">{unit}</span> : null}
      </span>
      {context ? <span className={`truncate text-caption ${tone === "ok" ? "text-ok" : tone === "bad" ? "text-bad" : "text-ink-3"}`}>{context}</span> : null}
    </div>
  );
}
