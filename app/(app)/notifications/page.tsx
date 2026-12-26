import type { Metadata } from "next";
import Link from "next/link";
import { markNotificationsReadAction } from "@/lib/admin/actions";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { firstOf } from "@/lib/format/shown";
import { formatText } from "@/lib/labels/format";
import { listNotifications } from "@/lib/admin/data";

export const metadata: Metadata = { title: "Notifications" };

/** Staff notification centre (07 §3.9): always on, newest first, kept 90 days. */
export default async function NotificationsPage({ searchParams }: PageProps<"/notifications">) {
  const ctx = await getShellContext();
  const asked = Number((await searchParams).page);
  const page = Number.isInteger(asked) && asked > 0 && asked < 10000 ? asked : 1;
  const { rows: items, more } = firstOf(await listNotifications(page), 50);
  const fmt = (iso: string) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: ctx.clock.timeZone }).format(new Date(iso));
  return (
    <PageFrame ctx={ctx} crumb="" title="Notifications">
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
        {page > 1 || more ? (
          <nav className="flex items-center gap-2 px-4 py-3" aria-label="Pages">
            <span className="flex-1 text-caption text-ink-3">Page {page}</span>
            {page > 1 ? <Link className="qd-btn qd-btn--secondary qd-btn--sm" href={`/notifications?page=${page - 1}`}>Newer</Link> : null}
            {more ? <Link className="qd-btn qd-btn--secondary qd-btn--sm" href={`/notifications?page=${page + 1}`}>Older</Link> : null}
          </nav>
        ) : null}
      </Panel>
    </PageFrame>
  );
}
