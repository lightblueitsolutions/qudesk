import type { ReactNode } from "react";

/** KPI strip (ux-spec 6.15): equal cells in one card, 6 on desktop, 3 under 1100 px, 2 on phones. No icons or colour fills. */
export function KpiStrip({ children }: { children: ReactNode }) {
  return (
    <section className="qd-figs tablet:grid-cols-3 mid:grid-cols-6">
      {children}
    </section>
  );
}

export function Kpi({ label, value, unit, context, tone }: {
  label: string; value: ReactNode; unit?: string; context?: ReactNode; tone?: "ok" | "bad";
}) {
  return (
    <div className="flex min-w-0 flex-col px-4 py-3.5">
      <span className="truncate text-small text-ink-3">{label}</span>
      <span className="figures truncate text-fig-m font-semibold tracking-tight text-ink">
        {value}
        {unit ? <span className="ml-1 text-table font-medium text-ink-3">{unit}</span> : null}
      </span>
      {context ? <span className={`text-caption ${tone === "ok" ? "text-ok" : tone === "bad" ? "text-bad" : "text-ink-3"}`}>{context}</span> : null}
    </div>
  );
}
