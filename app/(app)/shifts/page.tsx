import type { Metadata } from "next";
import Link from "next/link";
import { CopyLastWeek, UploadShifts } from "@/components/settings/setup-client";
import { Forbidden } from "@/components/shell/forbidden";
import { PageFrame } from "@/components/shell/page-frame";
import { ShiftBoard } from "@/components/shifts/shift-board";
import { getShellContext } from "@/lib/context/shell";
import { createT, formatText } from "@/lib/labels/format";
import { ERROR_MESSAGES } from "@/lib/server/errors";
import { shiftBoard } from "@/lib/server/shift-board";
import { addDays, mondayOf } from "@/lib/shifts/board";
import { sampleShiftSheet } from "@/lib/shifts/sheet";
import { zonedParts } from "@/lib/time/clock";
import { placeSuffix } from "@/lib/context/types";

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getShellContext();
  return { title: `${createT(ctx.labels)("{Shift_plural}")}${placeSuffix(ctx)}` };
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/**
 * Shifts (D-0122): the location's week (or one day) as a board of shift times by day. A
 * manager drags a provider onto a time and confirms; the weekly sheet upload and Copy last
 * week sit in the header. Limits, patterns and closed dates stay in Settings, Shifts.
 */
export default async function ShiftsPage({ searchParams }: PageProps<"/shifts">) {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const can = (p: string) => ctx.user.isSuperAdmin || ctx.permissions.has(p);
  const loc = ctx.currentLocation;
  if (!loc || !(can("shifts.view") || can("shifts.manage"))) {
    return <PageFrame ctx={ctx} crumb="" title={t("{Shift_plural}")}><Forbidden ctx={ctx} /></PageFrame>;
  }
  const canEdit = can("shifts.manage");
  const p = zonedParts(new Date(), loc.timeZone);
  const today = `${p.year}-${p.month}-${p.day}`;
  const sp = await searchParams;
  const view = one(sp.view) === "day" ? "day" : "week";
  const asked = one(sp.date);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : today;
  const monday = mondayOf(date);
  const days = view === "day" ? [date] : Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const step = view === "day" ? 1 : 7;
  const first = days[0]!;
  const data = await shiftBoard(loc.id, loc.timeZone, first, days[days.length - 1]!);
  const messages = Object.fromEntries(Object.entries(ERROR_MESSAGES).map(([k, v]) => [k, formatText(v, ctx.labels)]));
  const href = (v: string, d: string) => `/shifts?view=${v}&date=${d}`; // words-ok: route path, not interface text
  const range = view === "day"
    ? new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`))
    : `Week of ${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${monday}T00:00:00Z`))}`;

  return (
    <PageFrame ctx={ctx} crumb="" title={t("{Shift_plural}")}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1" role="group" aria-label="View">
          <Link href={href("week", date)} className="qd-opt" aria-pressed={view === "week"}><span>Week</span></Link>
          <Link href={href("day", view === "day" ? date : (date >= monday && date <= addDays(monday, 6) ? date : monday))} className="qd-opt" aria-pressed={view === "day"}><span>Day</span></Link>
        </div>
        <div className="flex items-center gap-1">
          <Link className="qd-btn qd-btn--ghost qd-btn--sm" href={href(view, addDays(date, -step))} aria-label={view === "day" ? "Previous day" : "Previous week"}>←</Link>
          <Link className="qd-btn qd-btn--secondary qd-btn--sm" href={href(view, today)}>Today</Link>
          <Link className="qd-btn qd-btn--ghost qd-btn--sm" href={href(view, addDays(date, step))} aria-label={view === "day" ? "Next day" : "Next week"}>→</Link>
        </div>
        <h2 className="text-table font-semibold text-ink">{range}</h2>
        <span className="text-caption text-ink-3">{loc.name}</span>
        <span className="flex-1" />
        {canEdit && data.providers.length && data.counters.length ? (
          <>
            {view === "week" ? <CopyLastWeek locationId={loc.id} week={monday} labels={{ button: "Copy last week" }} /> : null}
            <UploadShifts locationId={loc.id} messages={messages} sample={sampleShiftSheet(first, data.counters.map((c) => c.name), data.providers.map((x) => x.name))} />
          </>
        ) : null}
        <Link className="qd-btn qd-btn--ghost" href="/settings/shifts">Limits and patterns</Link>
      </div>
      <ShiftBoard
        key={`${loc.id}|${first}|${view}`}
        labels={ctx.labels}
        locationId={loc.id}
        days={days}
        today={today}
        timeFormat={ctx.clock.timeFormat}
        canEdit={canEdit}
        data={data}
      />
    </PageFrame>
  );
}
