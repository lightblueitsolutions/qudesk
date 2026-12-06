import "@/app/styles/print.css";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { PrintFit } from "@/components/print/print-fit";
import { loadShell } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { phoneText } from "@/lib/print/phone-text";
import { qrSvg } from "@/lib/print/qr";
import { tokenFieldsOf } from "@/lib/print/token-fields";
import { rpc } from "@/lib/server/rpc";
import { formatBusinessDate, formatTimeOf } from "@/lib/time/clock";

export const metadata: Metadata = { title: "Print" };

interface PrintData {
  token: string; provider_name: string | null; counter_name: string | null; hall_name: string | null; checked_in_at: string; business_date: string;
  ahead: number; estimate: { low: number; high: number } | null; organisation_name: string; location_name: string; location_phone: string | null;
  booked_date: string | null; booked_from: string | null; booked_to: string | null; time_zone: string | null;
  fields: unknown; shows_wait: boolean; qr_code: string | null;
}

/**
 * The 80 mm queue token (03 §13, owner layout D-0125): the token number first and largest,
 * then who and where (provider in full, counter, waiting area), then the times (booked for,
 * checked in, approximate wait), then the location and its contact number, and the tenant's
 * own text and QR at the bottom. Never a visitor's name or phone (non-negotiable 12).
 */
export default async function PrintTokenPage({ params, searchParams }: PageProps<"/print/token/[visitId]">) {
  const shell = await loadShell();
  if (shell.kind !== "tenant") redirect("/sign-in");
  const ctx = shell.ctx;
  const t = createT(ctx.labels);
  const { visitId } = await params;
  const reprint = (await searchParams).reprint === "1";
  const r = await rpc<PrintData>("print_token", { p_visit_id: visitId, p_reprint: reprint });
  if (!r.ok) notFound();
  const d = r.data;
  const f = tokenFieldsOf(d.fields);
  const tz = d.time_zone ?? ctx.currentLocation?.timeZone ?? ctx.clock.timeZone;
  const time = (iso: string) => formatTimeOf(iso, tz, ctx.clock.timeFormat);
  const host = (await headers()).get("host");
  const qr = d.qr_code && host ? qrSvg(`https://${host}/q/${d.qr_code}`) : null;
  const booked = f.booked && d.booked_from && d.booked_to && d.booked_date
    ? `${formatBusinessDate(d.booked_date)} · ${time(d.booked_from)} – ${time(d.booked_to)}` : null;
  const wait = d.shows_wait && d.estimate ? `About ${d.estimate.low} to ${d.estimate.high} min` : null;
  const rows: [string, string][] = [];
  if (booked) rows.push([t("{Booking}"), booked]);
  if (f.time) rows.push(["Checked in", `${formatBusinessDate(d.business_date)} · ${time(d.checked_in_at)}`]);
  if (wait) rows.push(["Waiting time", wait]);
  if (f.ahead) rows.push(["Ahead of you", String(d.ahead)]);

  return (
    <main className="qd-printpage">
      <PrintFit />
      {f.header ? <div className="meta pre">{f.header}</div> : null}
      <div className="label">{t("{Token}")}</div>
      <div className="num">{d.token}</div>
      {f.provider && d.provider_name ? <div className="who">{d.provider_name}</div> : null}
      {f.counter && d.counter_name ? <div className="dest">{d.counter_name}</div> : null}
      {f.hall ? <div className="meta">{d.hall_name ?? t("{Hall}")}</div> : null}
      {rows.length ? (
        <>
          <hr className="rule" />
          <dl className="kv">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </>
      ) : null}
      <hr className="rule" />
      {f.organisation ? <div className="biz">{d.organisation_name}</div> : null}
      <div className="meta">{d.location_name}</div>
      {d.location_phone ? <div className="phone">{phoneText(d.location_phone)}</div> : null}
      {qr || f.footer ? <hr className="rule" /> : null}
      {qr ? <div className="qr" dangerouslySetInnerHTML={{ __html: qr }} /> : null}
      {f.footer ? <div className="foot pre">{f.footer}</div> : null}
      {reprint ? <div className="foot">Reprint</div> : null}
    </main>
  );
}
