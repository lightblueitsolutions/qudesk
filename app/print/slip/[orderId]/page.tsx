import "@/app/styles/print.css";
import "@/app/styles/receipt.css";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PrintFit } from "@/components/print/print-fit";
import { ReceiptHead } from "@/components/print/receipt-head";
import { openShell } from "@/lib/context/shell";
import { formatDuration } from "@/lib/derivations/calling";
import { headers } from "next/headers";
import { createT } from "@/lib/labels/format";
import { tokenFieldsOf, type HeadData } from "@/lib/print/token-fields";
import { slipFieldsOf } from "@/lib/print/slip-fields";
import { printQr } from "@/lib/print/qr-code";
import { rpc } from "@/lib/server/rpc";
import { formatTimeOf } from "@/lib/time/clock";

export const metadata: Metadata = { title: "Print" };

interface SlipData {
  token: string; person_name: string | null; pipeline_name: string; opened_at: string; started_at: string | null; ready_at: string | null;
  stage_seconds: number | null; shows_durations: boolean; instructions: string | null; organisation_name: string; location_name: string; location_phone: string | null; time_zone: string | null; qr_code: string | null; location_id?: string; head: HeadData | null; fields: unknown; slip_fields?: unknown;
}

/**
 * The 80 mm pickup slip for a pipeline order (03 §13). The visitor's name is the one
 * personal detail allowed on a print (non-negotiable 12); never a phone.
 */
export default async function PrintSlipPage({ params }: PageProps<"/print/slip/[orderId]">) {
  const shell = await openShell();
  if (shell.kind !== "tenant") redirect("/sign-in");
  const ctx = shell.ctx;
  const t = createT(ctx.labels);
  const { orderId } = await params;
  const r = await rpc<SlipData>("print_slip", { p_order_id: orderId });
  if (!r.ok) notFound();
  const d = r.data;
  const tz = d.time_zone ?? ctx.currentLocation?.timeZone ?? ctx.clock.timeZone;
  const time = (iso: string) => formatTimeOf(iso, tz, ctx.clock.timeFormat);
  const host = (await headers()).get("host");
  const f = slipFieldsOf(d.slip_fields);
  const qr = await printQr(host, d);
  return (
    <main className="qd-printpage qd-receipt">
      <PrintFit />
      <ReceiptHead head={d.head} fields={tokenFieldsOf(d.fields)} />
      <hr className="rule" />
      {f.pipeline ? <div className="meta">{d.pipeline_name}</div> : null}
      <div className="meta">{t("{Token}")}</div>
      <div className="num">{d.token}</div>
      {f.name && d.person_name ? <div className="dest">{d.person_name}</div> : null}
      <hr className="rule" />
      {f.received ? <div className="meta">Received {time(d.opened_at)}</div> : null}
      {f.ready && d.ready_at ? <div className="meta">Ready {time(d.ready_at)}</div> : null}
      {d.shows_durations && d.stage_seconds != null ? <div className="meta">Took {formatDuration(d.stage_seconds)}</div> : null}
      {qr || d.instructions ? <hr className="rule" /> : null}
      {qr ? <div className="qr" dangerouslySetInnerHTML={{ __html: qr }} /> : null}
      {d.instructions ? <div className="foot pre">{d.instructions}</div> : null}
    </main>
  );
}
