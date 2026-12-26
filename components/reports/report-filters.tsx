"use client";

import { useRef } from "react";
import type { Split } from "@/lib/reports/catalogue";
import { PERIODS, type ReportFilters } from "@/lib/reports/params";
import { DateBox } from "@/components/ui/date-box";

export interface FilterText {
  location: string;
  allLocations: string;
  provider: string;
  allProviders: string;
  group: string;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SPLIT_TEXT: Record<Split, string> = { none: "No split", day: "By day", weekday: "By weekday", hour: "By hour" };
const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

/**
 * The report filter bar (ux-spec 10.14). A plain GET form: every change reloads the page
 * with the filters in the address, so a link or a refresh shows the same figures.
 */
export function ReportFilterBar({ action, f, text, locations, currentId, providers, canCompare, splits, without = [] }: {
  action: string; f: ReportFilters; text: FilterText; locations: { id: string; name: string }[]; currentId: string | null;
  providers: { id: string; name: string }[]; canCompare: boolean; splits: Split[]; without?: ("provider" | "hours")[];
}) {
  const form = useRef<HTMLFormElement>(null);
  const submit = () => form.current?.requestSubmit();
  const multi = f.scope === "all";
  return (
    <form ref={form} action={action} method="get" className="flex flex-wrap items-end gap-2 border-b border-line p-3" onChange={submit}>
      <Pick label="Period" name="period" value={f.period}>
        {PERIODS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
      </Pick>
      {f.period === "custom" ? (
        <>
          <label className="flex flex-col gap-1 text-caption text-ink-3">From
            <DateBox aria-label="From" name="from" defaultValue={f.from} />
          </label>
          <label className="flex flex-col gap-1 text-caption text-ink-3">To
            <DateBox aria-label="To" name="to" defaultValue={f.to} />
          </label>
        </>
      ) : null}
      <Pick label={text.location} name="loc" value={f.scope === "current" && currentId ? currentId : f.scope}>
        {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        {canCompare && locations.length > 1 ? <option value="all">{text.allLocations}</option> : null}
      </Pick>
      {without.includes("provider") ? null : (
        <Pick label={text.provider} name="provider" value={f.providerId}>
          <option value="">{text.allProviders}</option>
          {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Pick>
      )}
      <Pick label="Weekday" name="weekday" value={f.weekday ? String(f.weekday) : ""}>
        <option value="">Every day</option>
        {WEEKDAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}
      </Pick>
      {without.includes("hours") ? null : (
        <>
          <Pick label="From hour" name="hfrom" value={f.hourFrom === null ? "" : String(f.hourFrom)}>
            <option value="">Any</option>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hh(h)}</option>)}
          </Pick>
          <Pick label="To hour" name="hto" value={f.hourTo === null ? "" : String(f.hourTo)}>
            <option value="">Any</option>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hh(h)}</option>)}
          </Pick>
        </>
      )}
      {splits.length > 1 ? (
        <Pick label="Split" name="split" value={f.split}>
          {splits.map((s) => <option key={s} value={s}>{SPLIT_TEXT[s]}</option>)}
        </Pick>
      ) : null}
      {multi ? (
        <label className="qd-check h-10">
          <input type="checkbox" name="group" value="1" defaultChecked={f.group} />
          {text.group}
        </label>
      ) : null}
      <noscript><button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm">Apply</button></noscript>
      <span className="flex-1" />
      <span className="pb-2 text-caption text-ink-3">Medians first · figures recomputed from the event log</span>
    </form>
  );
}

function Pick({ label, name, value, children }: { label: string; name: string; value: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-caption text-ink-3">
      {label}
      <select name={name} defaultValue={value} key={value} className="qd-select w-auto min-w-32">{children}</select>
    </label>
  );
}
