import { PublicFrame } from "@/components/booking-link/public-frame";

/** Shown at once on a slow phone line, until the page itself is there. */
export default function Loading() {
  return (
    <PublicFrame busy>
      <p role="status" className="sr-only">Loading…</p>
      <div className="flex items-center gap-3 py-4.5" aria-hidden><span className="qd-skeleton block size-10" /><span className="qd-skeleton block h-10 flex-1" /></div>
      <span className="qd-skeleton block h-1.5 w-full" aria-hidden />
      <div className="flex flex-col gap-2.5 pt-5" aria-hidden>{["h-6.5 w-2/3", "h-9 w-full", "h-12.5 w-full"].map((w) => <span key={w} className={`qd-skeleton block ${w}`} />)}</div>
    </PublicFrame>
  );
}
