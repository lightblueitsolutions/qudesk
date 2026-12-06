import "@/app/styles/print.css";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { PrintFit } from "@/components/print/print-fit";
import { loadShell } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { qrSvg } from "@/lib/print/qr";
import { rpc } from "@/lib/server/rpc";
import { formatBusinessDate, formatTimeOf } from "@/lib/time/clock";

export const metadata: Metadata = { title: "Print" };

interface PrintData {
  token: string; provider_name: string | null; counter_name: string | null; hall_name: string | null; checked_in_at: string; business_date: string;
  ahead: number; estimate: { low: number; high: number } | null; booking_reference: string | null; organisation_name: string; location_name: string;
  fields: unknown; shows_wait: boolean; qr_code: string | null;
}
type Fields = { organisation: boolean; provider: boolean; counter: boolean; hall: boolean; time: boolean; ahead: boolean; reference: boolean; header: string; footer: string };

/** The template's field switches (#59): "all_fields_on" or an object of switches and texts. */
function fieldsOf(v: unknown): Fields {
  const all: Fields = { organisation: true, provider: true, counter: true, hall: true, time: true, ahead: true, reference: true, header: "", footer: "" };
  if (!v || typeof v !== "object") return all;
  const o = v as Record<string, unknown>;
  const b = (k: keyof Fields) => (typeof o[k] === "boolean" ? (o[k] as boolean) : (all[k] as boolean));
  const s = (k: "header" | "footer") => (typeof o[k] === "string" ? String(o[k]).slice(0, 200) : "");
  return { organisation: b("organisation"), provider: b("provider"), counter: b("counter"), hall: b("hall"), time: b("time"), ahead: b("ahead"), reference: b("reference"), header: s("header"), footer: s("footer") };
}

/** The 80 mm queue token print (03 §13). Never a name or phone (non-negotiable 12). */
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
  const f = fieldsOf(d.fields);
  const tz = ctx.currentLocation?.timeZone ?? ctx.clock.timeZone;
  const host = (await headers()).get("host");
  const qr = d.qr_code && host ? qrSvg(`https://${host}/q/${d.qr_code}`) : null;
  const where = [f.provider ? d.provider_name : null, f.counter ? d.counter_name : null, f.hall ? d.hall_name ?? t("{Hall}") : null].filter(Boolean).join(" · ");
  return (
    <main className="qd-printpage">
      <PrintFit />
      {f.organisation ? <div className="biz">{d.organisation_name}</div> : null}
      <div className="meta">{d.location_name}</div>
      {f.header ? <div className="meta">{f.header}</div> : null}
      <hr className="rule" />
      <div className="meta">{t("{Token}")}</div>
      <div className="num">{d.token}</div>
      {where ? <div className="dest">{where}</div> : null}
      <hr className="rule" />
      {f.time ? <div className="meta">{formatBusinessDate(d.business_date, true)} · {formatTimeOf(d.checked_in_at, tz, ctx.clock.timeFormat)}</div> : null}
      {f.ahead ? <div className="meta">People ahead: {d.ahead}</div> : null}
      {d.shows_wait && d.estimate ? <div className="meta">Wait about {d.estimate.low} to {d.estimate.high} min</div> : null}
      {f.reference && d.booking_reference ? <div className="meta">{t("{Booking_ref}")}: {d.booking_reference}</div> : null}
      {qr ? <div className="qr" dangerouslySetInnerHTML={{ __html: qr }} /> : null}
      {f.footer ? <div className="foot">{f.footer}</div> : null}
      {reprint ? <div className="foot">Reprint</div> : null}
    </main>
  );
}
