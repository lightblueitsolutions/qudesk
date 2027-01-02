import type { Metadata } from "next";
import { Phone, Upload } from "lucide-react";
import Link from "next/link";
import { BookToken } from "@/components/booking/book-token";
import { BookingsTable, BracketGrid, CallListButton } from "@/components/booking/bookings-client";
import { toAllowedPage } from "@/lib/nav/allowed";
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
  if (!loc || !can("bookings.view")) toAllowedPage(ctx);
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
        <div key={c.shift_id} className="qd-msg qd-msg--warning items-center" role="alert">
          <Phone size={16} aria-hidden />
          <div className="qd-msg__body">
            {t("{name}'s {shift} is cancelled. {n} {booking_plural} need a call.", { name: c.provider_name, n: c.to_call })}
          </div>
          <CallListButton labels={ctx.labels} locationId={loc.id} timeZone={loc.timeZone} timeFormat={ctx.clock.timeFormat} />
        </div>
      ))}

      <div className="flex flex-wrap items-center gap-2">
        <nav className="qd-pills" aria-label="Date">
          {chips.map((d) => (
            <Link key={d} href={`/bookings?date=${d}`} className="qd-pill" aria-current={d === date ? "date" : undefined}>{d === today ? "Today" : formatBusinessDate(d, ctx.clock.dateFormat)}</Link>
          ))}
        </nav>
        <div className="ml-auto flex flex-wrap items-center gap-2">
        <form className="flex items-center gap-2" action="/bookings">
          <label><span className="sr-only">Date</span><DateBox aria-label="Date" name="date" defaultValue={date} className="w-40 max-tablet:w-50" /></label>
          <button type="submit" className="qd-btn qd-btn--secondary">Go</button>
        </form>
        {can("bookings.create") ? (
          <>
            <Link href="/bookings/list" className="qd-btn qd-btn--secondary"><Upload size={16} aria-hidden />Book from a list</Link>
            <BookToken {...bookProps} variant="inline" />
          </>
        ) : null}
        </div>
      </div>
      <BracketGrid labels={ctx.labels} shifts={data.shifts} timeZone={loc.timeZone} timeFormat={ctx.clock.timeFormat} />
      <FillLegend />

      <Panel
        className="flex-1"
        bodyClassName=""
        title={t("{Booking_plural} for {d}", { d: formatBusinessDate(date, ctx.clock.dateFormat, true) })}
        meta={`${live.length}`}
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
    <p className="qd-legend">
      {items.map(([c, l]) => (
        <span key={l}><i className={c} aria-hidden />{l}</span>
      ))}
    </p>
  );
}
