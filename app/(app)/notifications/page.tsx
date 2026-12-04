import type { Metadata } from "next";
import Link from "next/link";
import { markNotificationsReadAction } from "@/app/actions/admin";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { formatText } from "@/lib/labels/format";
import { listNotifications } from "@/lib/server/queries";

export const metadata: Metadata = { title: "Notifications" };

/** Staff notification centre (07 §3.9): always on, newest first, kept 90 days. */
export default async function NotificationsPage() {
  const ctx = await getShellContext();
  const items = await listNotifications(1);
  const fmt = (iso: string) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: ctx.clock.timeZone }).format(new Date(iso));
  return (
    <PageFrame ctx={ctx} crumb={ctx.organisation.name} title="Notifications">
      <Panel
        title="Notifications"
        meta="Kept for 90 days"
        actions={ctx.unreadNotifications ? (
          <form action={markNotificationsReadAction}><button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm">Mark all as read</button></form>
        ) : null}
        bodyClassName=""
      >
        {items.length === 0 ? <p className="p-6 text-center text-table text-ink-3">Nothing yet.</p> : null}
        <ul>
          {items.map((n) => (
            <li key={n.id} className={`flex items-start gap-3 border-b border-line px-4 py-3 ${n.read_at ? "" : "bg-brand-subtle"}`}>
              <span className={`mt-1.5 size-2 shrink-0 rounded-full ${n.read_at ? "bg-line" : "bg-brand"}`} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-table text-ink">{formatText(n.body?.text ?? n.kind, ctx.labels)}</p>
                <p className="text-caption text-ink-3">{fmt(n.created_at)}</p>
              </div>
              {n.link ? <Link href={n.link} className="qd-btn qd-btn--ghost qd-btn--sm">Open</Link> : null}
              {!n.read_at ? (
                <form action={markNotificationsReadAction}>
                  <input type="hidden" name="id" value={n.id} />
                  <button type="submit" className="qd-btn qd-btn--ghost qd-btn--sm">Mark read</button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      </Panel>
    </PageFrame>
  );
}
