import type { Metadata } from "next";
import { Bell, Check } from "lucide-react";
import Link from "next/link";
import { markNotificationsReadAction } from "@/lib/admin/actions";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { firstOf } from "@/lib/format/shown";
import { formatText } from "@/lib/labels/format";
import { listNotifications } from "@/lib/admin/data";
import { formatWhen } from "@/lib/time/clock";

export const metadata: Metadata = { title: "Notifications" };

/** Staff notification centre (07 §3.9): always on, newest first, kept 90 days. */
export default async function NotificationsPage({ searchParams }: PageProps<"/notifications">) {
  const ctx = await getShellContext();
  const asked = Number((await searchParams).page);
  const page = Number.isInteger(asked) && asked > 0 && asked < 10000 ? asked : 1;
  const { rows: items, more } = firstOf(await listNotifications(page), 50);
  return (
    <PageFrame ctx={ctx} crumb="" title="Notifications">
      {items.length || ctx.unreadNotifications ? (
        <div className="flex min-h-9 items-center gap-2">
          <p className="flex-1 text-ink-3">Kept for 90 days</p>
          {ctx.unreadNotifications ? (
            <form action={markNotificationsReadAction}><button type="submit" className="qd-btn qd-btn--secondary"><Check size={16} aria-hidden />Mark all as read</button></form>
          ) : null}
        </div>
      ) : null}
      {items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-5 py-9 text-center text-ink-3"><Bell size={26} strokeWidth={1.5} aria-hidden /><p>Nothing yet.</p></div>
      ) : (
        <Panel bodyClassName="">
          <ul>
            {items.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-4 py-3 first:border-0">
                <span className={`size-2 shrink-0 rounded-full ${n.read_at ? "bg-transparent" : "bg-brand"}`} aria-hidden />
                <div className="min-w-0 flex-[1_1_220px]">
                  <p className={n.read_at ? "" : "font-semibold"}>{formatText(n.body?.text ?? n.kind, ctx.labels)}</p>
                  <p className="figures text-small text-ink-3">{formatWhen(n.created_at, ctx.clock)}</p>
                </div>
                {!n.read_at ? (
                  <form action={markNotificationsReadAction}>
                    <input type="hidden" name="id" value={n.id} />
                    <button type="submit" className="qd-btn qd-btn--ghost qd-btn--sm">Mark read</button>
                  </form>
                ) : null}
                {n.link ? <Link href={n.link} className="qd-btn qd-btn--secondary qd-btn--sm">Open</Link> : null}
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {page > 1 || more ? (
        <nav className="flex items-center justify-center gap-2" aria-label="Pages">
          {page > 1 ? <Link className="qd-btn qd-btn--secondary" href={`/notifications?page=${page - 1}`}>Newer</Link> : null}
          <span className="figures text-small text-ink-3">Page {page}</span>
          {more ? <Link className="qd-btn qd-btn--secondary" href={`/notifications?page=${page + 1}`}>Older</Link> : null}
        </nav>
      ) : null}
    </PageFrame>
  );
}
