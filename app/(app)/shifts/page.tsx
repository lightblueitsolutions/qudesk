import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import { CopyLastWeek } from "@/components/settings/setup-client";
import { toAllowedPage } from "@/lib/nav/allowed";
import { PageFrame } from "@/components/shell/page-frame";
import { ShiftBoard } from "@/components/shifts/shift-board";
import { ShiftWeekList } from "@/components/settings/shifts-section";
import { screenById } from "@/lib/settings/screens";
import { DateJump } from "@/components/shifts/date-jump";
import { ShiftMore } from "@/components/shifts/shift-more";
import { getShellContext } from "@/lib/context/shell";
import { createT, formatText } from "@/lib/labels/format";
import { ERROR_MESSAGES } from "@/lib/server/errors";
import { shiftBoard } from "@/lib/shifts/board-data";
import { addDays, mondayOf } from "@/lib/shifts/board";
import { sampleShiftSheet } from "@/lib/shifts/sheet";
import { businessDate, formatBusinessDate, formatDayMonth, formatPlainDate } from "@/lib/time/clock";
import { realDate } from "@/lib/time/days";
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
  if (!loc || !(can("shifts.view") || can("shifts.manage"))) toAllowedPage(ctx);
  const canEdit = can("shifts.manage");
  const today = businessDate(new Date(), loc.timeZone, loc.dayStartHour);
  const sp = await searchParams;
  const view = one(sp.view) === "day" ? "day" : one(sp.view) === "list" ? "list" : "week";
  const asked = one(sp.date);
  const date = realDate(asked) ?? today;
  const monday = mondayOf(date);
  const days = view === "day" ? [date] : Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const step = view === "day" ? 1 : 7;
  const first = days[0]!;
  const data = await shiftBoard(loc.id, loc.timeZone, loc.dayStartHour, first, days[days.length - 1]!);
  const messages = Object.fromEntries(Object.entries(ERROR_MESSAGES).map(([k, v]) => [k, formatText(v, ctx.labels)]));
  const href = (v: string, d: string) => `/shifts?view=${v}&date=${d}`; // words-ok: route path, not interface text
  const range = view === "day"
    ? formatBusinessDate(date, ctx.clock.dateFormat, true)
    : `Week of ${formatDayMonth(monday, ctx.clock.dateFormat)}`;

  const weekEnd = addDays(monday, 6);
  const sub = view === "day"
    ? (date === today ? "Today" : "")
    : `${formatPlainDate(monday, ctx.clock.dateFormat)} – ${formatPlainDate(weekEnd, ctx.clock.dateFormat)}`;
  const settingsTitle = `${screenById("shift-patterns")!.name} and ${screenById("holidays")!.name} in Settings`;
  const ready = Boolean(data.providers.length && data.counters.length);

  return (
    <PageFrame ctx={ctx} crumb="" title={t("{Shift_plural}")}>
      {/* Toolbar (D-0133, D-0490): where you are on the left, what you can do on the right. */}
      <div className="flex flex-wrap items-center gap-2" data-testid="shift-toolbar">
        <nav className="qd-seg" aria-label="View">
          <Link href={href("week", date)} aria-current={view === "week" ? "true" : undefined}>Week</Link>
          <Link href={href("day", view === "day" ? date : (date >= monday && date <= weekEnd ? date : monday))} aria-current={view === "day" ? "true" : undefined}>Day</Link>
          <Link href={href("list", date)} aria-current={view === "list" ? "true" : undefined} title={t("Each {shift} with its limits")}>Limits</Link>
        </nav>
        <div className="flex items-center gap-1">
          <Link className="qd-btn qd-btn--secondary qd-btn--icon" href={href(view, addDays(date, -step))} aria-label={view === "day" ? "Previous day" : "Previous week"} title={view === "day" ? "Previous day" : "Previous week"}>
            <ChevronLeft size={16} aria-hidden />
          </Link>
          <Link className="qd-btn qd-btn--secondary" href={href(view, today)} aria-current={days.includes(today) ? "date" : undefined}>Today</Link>
          <Link className="qd-btn qd-btn--secondary qd-btn--icon" href={href(view, addDays(date, step))} aria-label={view === "day" ? "Next day" : "Next week"} title={view === "day" ? "Next day" : "Next week"}>
            <ChevronRight size={16} aria-hidden />
          </Link>
          <DateJump view={view} date={date} />
        </div>
        <h2 className="min-w-44 flex-1 font-semibold" data-testid="shift-range">
          {range}{sub ? <span className="figures block text-caption font-normal text-ink-3">{sub}</span> : null}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && ready ? (
            <>
              {view === "week" ? <CopyLastWeek locationId={loc.id} week={monday} labels={{ button: "Copy last week" }} /> : null}
              <ShiftMore labels={ctx.labels} locationId={loc.id} slots={data.slots} savedTimes={data.savedTimes} messages={messages} settingsTitle={settingsTitle}
                sample={sampleShiftSheet(first, data.counters.map((c) => c.name), data.providers.map((x) => x.name))} />
            </>
          ) : <Link className="qd-btn qd-btn--secondary" href="/settings/shift-patterns" title={settingsTitle}><SlidersHorizontal size={16} aria-hidden />Patterns and holidays</Link>}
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
