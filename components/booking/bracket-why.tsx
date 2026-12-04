import type { ReactNode } from "react";
import type { Band, BracketFill, BracketInputs } from "@/lib/derivations/bracket-fill";
import type { createT } from "@/lib/labels/format";

export const BAND_CLASS: Record<Band, string> = {
  green: "bg-fill-green", blue: "bg-fill-blue", amber: "bg-fill-amber", red: "bg-fill-red", black: "bg-fill-black",
};

export function bracketRange(f: { start: string; end: string }, time: (iso: string) => string) {
  return `${time(f.start)}–${time(f.end)}`;
}

const round1 = (n: number) => (Math.round(n * 10) / 10).toString();

/** The why line for one bracket (03 §3.3, ux-spec 6.29): what goes into its fill. */
export function BracketWhy({ t, fill, inputs, time, children, who }: {
  t: ReturnType<typeof createT>; fill: BracketFill; inputs: BracketInputs; time: (iso: string) => string; children?: ReactNode; who?: string;
}) {
  const useToday = (inputs.servedToday ?? 0) >= 5 && inputs.todayMedianMinutes;
  const median = useToday ? inputs.todayMedianMinutes! : inputs.medianMinutes ?? inputs.targetMinutes;
  const minutes = (new Date(fill.end).getTime() - new Date(fill.start).getTime()) / 60000;
  const medianWord = useToday ? "today's median" : inputs.medianMinutes ? "median" : "target";
  const pct = Number.isFinite(fill.fill) ? `${fill.percent}%` : "full";
  return (
    <div className="flex flex-col gap-1 rounded-sm border border-line bg-sunken px-2.5 py-2 text-body text-ink-2" data-testid="bracket-why">
      {children}
      <span>
        <strong className="text-ink">{who ? `${who}, ` : ""}{bracketRange(fill, time)}: {pct} expected.</strong>{" "}
        {fill.booked} booked × {Math.round(inputs.showUpRate * 100)}% show-up, {t("about {n} {walk_in_plural} usual", { n: round1(fill.walkins) })},{" "}
        {round1(fill.carryIn)} still waiting from the half hour before. Capacity {fill.capacity} ({minutes - fill.lateStartApplied} min ÷ {medianWord} {median} min
        {fill.lateStartApplied ? `, less the usual ${fill.lateStartApplied}-minute late start` : ""}).
      </span>
    </div>
  );
}
