import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, CalendarRange, ChevronLeft, ChevronRight, List, SlidersHorizontal } from "lucide-react";
import { CopyLastWeek, UploadShifts } from "@/components/settings/setup-client";
import { Forbidden } from "@/components/shell/forbidden";
import { PageFrame } from "@/components/shell/page-frame";
import { ShiftBoard } from "@/components/shifts/shift-board";
import { ShiftWeekList } from "@/components/settings/shifts-section";
import { screenById } from "@/lib/settings/screens";
import { DateJump } from "@/components/shifts/date-jump";
import { ShiftTimesButton } from "@/components/shifts/shift-times";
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
 * week sit in the header. The Limits view lists each shift with its booking limits (it was the
 * Settings week grid, D-0158); patterns and closed dates are Settings, Shift Patterns and Holidays.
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
  const view = one(sp.view) === "day" ? "day" : one(sp.view) === "list" ? "list" : "week";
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

  const weekEnd = addDays(monday, 6);
  const sub = view === "day"
    ? (date === today ? "Today" : "")
    : `${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${monday}T00:00:00Z`))} – ${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${weekEnd}T00:00:00Z`))}`;
  const ready = Boolean(data.providers.length && data.counters.length);

  return (
    <PageFrame ctx={ctx} crumb="" title={t("{Shift_plural}")}>
      {/* Toolbar (D-0133): where you are on the left, what you can do on the right. */}
      <div className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-3" data-testid="shift-toolbar">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="inline-flex rounded-control border border-line bg-sunken p-0.5" role="group" aria-label="View">
            <Link href={href("week", date)} aria-pressed={view === "week"}
              className={`inline-flex h-8 items-center gap-1.5 rounded-control px-3 text-table font-semibold ${view === "week" ? "bg-surface text-ink shadow-sm" : "text-ink-3 hover:text-ink"}`}>
              <CalendarRange className="size-4" aria-hidden />Week
            </Link>
            <Link href={href("day", view === "day" ? date : (date >= monday && date <= weekEnd ? date : monday))} aria-pressed={view === "day"}
              className={`inline-flex h-8 items-center gap-1.5 rounded-control px-3 text-table font-semibold ${view === "day" ? "bg-surface text-ink shadow-sm" : "text-ink-3 hover:text-ink"}`}>
              <CalendarDays className="size-4" aria-hidden />Day
            </Link>
            <Link href={href("list", date)} aria-pressed={view === "list"} title={t("Each {shift} with its limits")}
              className={`inline-flex h-8 items-center gap-1.5 rounded-control px-3 text-table font-semibold ${view === "list" ? "bg-surface text-ink shadow-sm" : "text-ink-3 hover:text-ink"}`}>
              <List className="size-4" aria-hidden />Limits
            </Link>
          </div>
          <div className="flex items-center gap-1">
            <Link className="qd-btn qd-btn--secondary qd-btn--sm" style={{ padding: 0, width: 32 }} href={href(view, addDays(date, -step))} aria-label={view === "day" ? "Previous day" : "Previous week"} title={view === "day" ? "Previous day" : "Previous week"}>
              <ChevronLeft className="size-4" aria-hidden />
            </Link>
            <Link className="qd-btn qd-btn--secondary qd-btn--sm" href={href(view, today)} aria-current={days.includes(today) ? "date" : undefined}>Today</Link>
            <Link className="qd-btn qd-btn--secondary qd-btn--sm" style={{ padding: 0, width: 32 }} href={href(view, addDays(date, step))} aria-label={view === "day" ? "Next day" : "Next week"} title={view === "day" ? "Next day" : "Next week"}>
              <ChevronRight className="size-4" aria-hidden />
            </Link>
            <DateJump view={view} date={date} />
          </div>
          <div className="flex min-w-0 flex-col">
            <h2 className="text-body font-semibold text-ink" data-testid="shift-range">{range}</h2>
            <span className="truncate text-caption text-ink-3">{[sub, loc.shortName || loc.name].filter(Boolean).join(" · ")}</span>
          </div>
          <span className="flex-1" />
          <div className="flex flex-wrap items-center gap-2">
            {canEdit && ready ? (
              <>
                <ShiftTimesButton labels={ctx.labels} locationId={loc.id} slots={data.slots} savedTimes={data.savedTimes} />
                {view === "week" ? <CopyLastWeek locationId={loc.id} week={monday} labels={{ button: "Copy last week" }} /> : null}
                <UploadShifts locationId={loc.id} messages={messages} sample={sampleShiftSheet(first, data.counters.map((c) => c.name), data.providers.map((x) => x.name))} />
              </>
            ) : null}
            <Link className="qd-btn qd-btn--ghost" href="/settings/shift-patterns" title={`${screenById("shift-patterns")!.name} and ${screenById("holidays")!.name} in Settings`}>
              <SlidersHorizontal className="size-4" aria-hidden />Patterns and holidays
            </Link>
          </div>
        </div>
      </div>
      {view === "list" ? <ShiftWeekList ctx={ctx} week={monday} /> : <ShiftBoard
        key={`${loc.id}|${first}|${view}`}
        labels={ctx.labels}
        locationId={loc.id}
        days={days}
        today={today}
        timeFormat={ctx.clock.timeFormat}
        canEdit={canEdit}
        data={data}
      />}
    </PageFrame>
  );
}
