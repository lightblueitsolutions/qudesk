import type { Metadata } from "next";
import Link from "next/link";
import { BookedListTable, BookFromList, type BookedList } from "@/components/booking/booking-list";
import { Forbidden } from "@/components/shell/forbidden";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { placeSuffix } from "@/lib/context/types";
import { createT } from "@/lib/labels/format";
import { rpc } from "@/lib/server/rpc";
import { Unreachable } from "@/lib/server/trouble";
import { listProviders } from "@/lib/setup/data";
import { businessDate, formatDayOf, formatTimeOf } from "@/lib/time/clock";

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getShellContext();
  return { title: `${createT(ctx.labels)("{Booking_plural} from a list")}${placeSuffix(ctx)}` };
}

interface Recent { id: string; created_at: string; consent: boolean; confirmed_by: string | null; bookings: number; sent: number }

/** {Booking_plural} from a list (D-0387): upload and confirm, or, with ?id=, one booked list and its messages. */
export default async function BookingListPage({ searchParams }: PageProps<"/bookings/list">) {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const title = t("{Booking_plural} from a list");
  const loc = ctx.currentLocation;
  if (!loc || !(ctx.user.isSuperAdmin || ctx.permissions.has("bookings.create"))) return <PageFrame ctx={ctx} crumb="" title={title}><Forbidden ctx={ctx} /></PageFrame>;
  const id = (await searchParams).id;
  const asked = typeof id === "string" && /^[0-9a-f-]{36}$/.test(id) ? id : null;
  const [one, recent, providers] = await Promise.all([
    asked ? rpc<BookedList>("booking_list", { p_list_id: asked }) : null,
    rpc<Recent[]>("booking_lists_recent", { p_location_id: loc.id }),
    listProviders(),
  ]);
  if (!recent.ok && recent.code === "unreachable") throw new Unreachable();
  const list = one?.ok && one.data.location_id === loc.id ? one.data : null;
  const clock = { timeZone: loc.timeZone, timeFormat: ctx.clock.timeFormat, dateFormat: ctx.clock.dateFormat };
  const when = (iso: string) => `${formatDayOf(iso, loc.timeZone, ctx.clock.dateFormat)}, ${formatTimeOf(iso, loc.timeZone, ctx.clock.timeFormat)}`;
  const name = providers.rows.find((p) => (providers.locations.get(p.id) ?? []).includes(loc.id))?.name ?? "";
  const today = businessDate(new Date(), loc.timeZone, loc.dayStartHour);
  const tomorrow = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10);
  const sample = [["Mobile", "Name", "Date", t("{Provider}"), t("{Shift} start")], ["98765 43210", "Asha", tomorrow, name, ""]];
  const lists = recent.ok ? recent.data : [];
  return (
    <PageFrame ctx={ctx} crumb="" title={title}>
      <Link href={list ? "/bookings/list" : "/bookings"} className="self-start text-table text-ink-2 underline">{list ? "Another list" : t("Back to {booking_plural}")}</Link>
      {asked && !list ? <p className="text-body text-bad" role="alert">{t("This list was not found at this {location}.")}</p> : null}
      {list ? (
        <Panel title={t(list.rows.length === 1 ? "1 {booking} made" : "{n} {booking_plural} made", { n: list.rows.length })} meta={list.confirmed_by ? `${when(list.created_at)} · ${list.confirmed_by}` : when(list.created_at)}>
          <BookedListTable key={list.id} labels={ctx.labels} list={list} clock={clock} />
        </Panel>
      ) : (
        <Panel title="Upload a sheet">
          <BookFromList labels={ctx.labels} locationId={loc.id} organisationName={ctx.organisation.name} sample={sample} clock={clock} />
        </Panel>
      )}
      {!list && lists.length ? (
        <Panel title="Lists booked before" bodyClassName="">
          <ul>
            {lists.map((l) => (
              <li key={l.id} className="border-b border-line last:border-0">
                <Link href={`/bookings/list?id=${l.id}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-table hover:bg-sunken">
                  <span>{when(l.created_at)}{l.confirmed_by ? ` · ${l.confirmed_by}` : ""}</span>
                  <span className="figures text-ink-2">{t("{n} {booking_plural}", { n: l.bookings })} · {l.consent ? `${l.sent} messages opened` : "no messages"}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </PageFrame>
  );
}
