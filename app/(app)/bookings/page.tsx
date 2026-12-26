import type { Metadata } from "next";
import Link from "next/link";
import { BookToken } from "@/components/booking/book-token";
import { BookingsTable, BracketGrid, CallListButton } from "@/components/booking/bookings-client";
import { Forbidden } from "@/components/shell/forbidden";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { bookingsScreen } from "@/lib/booking/data";
import { businessDate, formatBusinessDate } from "@/lib/time/clock";
import { realDate } from "@/lib/time/days";
import { placeSuffix } from "@/lib/context/types";
import { DateBox } from "@/components/ui/date-box";

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getShellContext();
  return { title: `${createT(ctx.labels)("{Booking_plural}")}${placeSuffix(ctx)}` };
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/** Bookings (ux-spec 10.12, template D): date, bracket grid with the why line, the day's list, the call list. */
export default async function BookingsPage({ searchParams }: PageProps<"/bookings">) {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const can = (p: string) => ctx.user.isSuperAdmin || ctx.permissions.has(p);
  const loc = ctx.currentLocation;
  if (!loc || !can("bookings.view")) {
    return <PageFrame ctx={ctx} crumb="" title={t("{Booking_plural}")}><Forbidden ctx={ctx} /></PageFrame>;
  }
  const today = businessDate(new Date(), loc.timeZone, loc.dayStartHour);
  const asked = one((await searchParams).date);
  const date = realDate(asked) ?? today;
  const data = await bookingsScreen(loc.id, date);
  const chips = [today, ...data.nextDates.filter((d) => d !== today)].slice(0, 6);
  if (!chips.includes(date)) chips.push(date);
  chips.sort();

  const bookProps = {
    labels: ctx.labels, locationId: loc.id, locationName: loc.name, organisationName: ctx.organisation.name,
    countryCode: ctx.organisation.countryCode, timeZone: loc.timeZone, timeFormat: ctx.clock.timeFormat, today,
    canNoMobile: can("bookings.no_mobile"), canOverride: can("caps.override"),
  };
  const live = data.bookings.filter((b) => b.status === "booked");

  return (
    <PageFrame ctx={ctx} crumb="" title={t("{Booking_plural}")}>
      {data.cancelled.filter((c) => c.to_call > 0).map((c) => (
        <div key={c.shift_id} className="qd-msg qd-msg--danger flex items-center gap-3" role="alert">
          <div className="qd-msg__body flex-1">
            {t("{name}'s {shift} is cancelled. {n} {booking_plural} need a call.", { name: c.provider_name, n: c.to_call })}
          </div>
          <CallListButton labels={ctx.labels} locationId={loc.id} timeZone={loc.timeZone} timeFormat={ctx.clock.timeFormat} />
        </div>
      ))}

      <Panel bodyClassName="flex flex-col gap-4 p-4">
        <form className="flex flex-wrap items-center gap-2" action="/bookings">
          <label className="qd-field flex-row items-center gap-2">
            <span className="sr-only">Date</span>
            <DateBox aria-label="Date" name="date" defaultValue={date} />
          </label>
          <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm">Go</button>
          {chips.map((d) => (
            <Link key={d} href={`/bookings?date=${d}`} className="qd-opt" aria-current={d === date ? "date" : undefined}>
              <span>{d === today ? "Today" : formatBusinessDate(d, ctx.clock.dateFormat)}</span>
            </Link>
          ))}
          <span className="flex-1" />
          <FillLegend />
        </form>
        <BracketGrid labels={ctx.labels} shifts={data.shifts} timeZone={loc.timeZone} timeFormat={ctx.clock.timeFormat} />
      </Panel>

      <Panel
        className="flex-1"
        bodyClassName=""
        title={t("{Booking_plural} for {d}", { d: formatBusinessDate(date, ctx.clock.dateFormat, true) })}
        meta={`${live.length}`}
        actions={can("bookings.create") ? (
          <span className="flex flex-wrap items-center gap-2">
            <Link href="/bookings/list" className="qd-btn qd-btn--secondary qd-btn--sm">Book from a list</Link>
            <BookToken {...bookProps} variant="inline" />
          </span>
        ) : null}
      >
        <BookingsTable
          labels={ctx.labels}
          bookings={data.bookings}
          locationId={loc.id}
          today={today}
          timeZone={loc.timeZone}
          timeFormat={ctx.clock.timeFormat}
          canCancel={can("bookings.cancel")}
          canMove={can("bookings.edit")}
          canOverride={can("caps.override")}
        />
      </Panel>
    </PageFrame>
  );
}

function FillLegend() {
  const items = [["bg-fill-green", "quiet"], ["bg-fill-blue", "10–40%"], ["bg-fill-amber", "40–70%"], ["bg-fill-red", "70–99%"], ["bg-fill-black", "full"]] as const;
  return (
    <span className="flex flex-wrap items-center gap-3 text-caption text-ink-3">
      {items.map(([c, l]) => (
        <span key={l} className="inline-flex items-center gap-1"><span className={`inline-block size-2.5 rounded-xs ${c}`} aria-hidden />{l}</span>
      ))}
    </span>
  );
}
