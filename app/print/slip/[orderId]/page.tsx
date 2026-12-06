import "@/app/styles/print.css";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PrintFit } from "@/components/print/print-fit";
import { loadShell } from "@/lib/context/shell";
import { formatDuration } from "@/lib/derivations/calling";
import { createT } from "@/lib/labels/format";
import { rpc } from "@/lib/server/rpc";
import { formatTimeOf } from "@/lib/time/clock";

export const metadata: Metadata = { title: "Print" };

interface SlipData {
  token: string; person_name: string | null; pipeline_name: string; opened_at: string; started_at: string | null; ready_at: string | null;
  stage_seconds: number | null; shows_durations: boolean; instructions: string | null; organisation_name: string; location_name: string; time_zone: string;
}

/**
 * The 80 mm pickup slip for a pipeline order (03 §13). The visitor's name is the one
 * personal detail allowed on a print (non-negotiable 12); never a phone.
 */
export default async function PrintSlipPage({ params }: PageProps<"/print/slip/[orderId]">) {
  const shell = await loadShell();
  if (shell.kind !== "tenant") redirect("/sign-in");
  const ctx = shell.ctx;
  const t = createT(ctx.labels);
  const { orderId } = await params;
  const r = await rpc<SlipData>("print_slip", { p_order_id: orderId });
  if (!r.ok) notFound();
  const d = r.data;
  const time = (iso: string) => formatTimeOf(iso, d.time_zone, ctx.clock.timeFormat);
  return (
    <main className="qd-printpage">
      <PrintFit />
      <div className="biz">{d.organisation_name}</div>
      <div className="meta">{d.location_name}</div>
      <hr className="rule" />
      <div className="meta">{d.pipeline_name}</div>
      <div className="meta">{t("{Token}")}</div>
      <div className="num">{d.token}</div>
      {d.person_name ? <div className="dest">{d.person_name}</div> : null}
      <hr className="rule" />
      <div className="meta">Received {time(d.opened_at)}</div>
      {d.ready_at ? <div className="meta">Ready {time(d.ready_at)}</div> : null}
      {d.shows_durations && d.stage_seconds != null ? <div className="meta">Took {formatDuration(d.stage_seconds)}</div> : null}
      {d.instructions ? <div className="foot">{d.instructions}</div> : null}
    </main>
  );
}
