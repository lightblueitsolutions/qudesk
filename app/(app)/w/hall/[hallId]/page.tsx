import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel } from "@/components/ui/panel";
import { HallDesk } from "@/components/calling/hall-desk";
import type { HallView } from "@/components/calling/types";
import { toAllowedPage } from "@/lib/nav/allowed";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { rpc } from "@/lib/server/rpc";

export const metadata: Metadata = { title: "Desk" };

/** Hall desk (ux-spec §5.1 `/w/hall/{hallId}`, 10.4): the queue operator's board for one hall. */
export default async function HallDeskPage({ params }: PageProps<"/w/hall/[hallId]">) {
  const { hallId } = await params;
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const loc = ctx.currentLocation;
  if (!loc) notFound();
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  if (!can("calls.manage")) toAllowedPage(ctx);
  const view = await rpc<HallView>("hall_desk_view", { p_hall_id: hallId });
  if (!view.ok && view.code === "not_found") notFound();
  return (
    <PageFrame ctx={ctx} crumb={`Workspaces / ${t("{Queue_operator}")}`} title={`${view.ok ? view.data.hall.name ?? t("{Hall}") : t("{Hall}")} · ${t("{Queue_operator} desk")}`}>
      {view.ok ? (
        <HallDesk labels={ctx.labels} view={view.data} timeZone={loc.timeZone ?? ctx.clock.timeZone} timeFormat={ctx.clock.timeFormat}
          canTransfer={can("transfers.create")} canReturning={can("returning.create")} />
      ) : <Panel><p className="text-body text-bad">{t("This {hall} could not load. Refresh to try again.")}</p></Panel>}
    </PageFrame>
  );
}
