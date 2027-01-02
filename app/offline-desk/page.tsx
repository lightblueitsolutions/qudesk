import type { Metadata } from "next";
import { OfflinePage } from "@/components/offline/offline-page";

export const metadata: Metadata = { title: "No internet · QuDesk" };

/**
 * The one page the front desk's service worker keeps (06 §5, D-0347). It is the same for
 * everybody and holds nobody's data, so it needs no sign-in; the browser fills it from what
 * the desk kept.
 */
export default function Page() {
  return <OfflinePage />;
}
