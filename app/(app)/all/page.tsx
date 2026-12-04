import type { Metadata } from "next";
import { chooseLocationAction } from "@/app/actions/admin";
import { PageFrame } from "@/components/shell/page-frame";
import { Forbidden } from "@/components/shell/forbidden";
import { Panel, Table, Td } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getShellContext();
  return { title: `${createT(ctx.labels)("All {location_plural}")} · ${ctx.organisation.name}` };
}

/**
 * All {location_plural} (ux-spec §10.0). Phase 1 lists the locations; the KPI strip and
 * the workspace comparison fill in with the day's figures from phase 5 onward.
 */
export default async function AllLocationsPage() {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const title = t("All {location_plural}");
  if (!ctx.user.isSuperAdmin && ctx.locations.length < 2) {
    return <PageFrame ctx={ctx} crumb={ctx.organisation.name} title={title}><Forbidden ctx={ctx} /></PageFrame>;
  }
  return (
    <PageFrame ctx={ctx} crumb={`${ctx.organisation.name} · ${ctx.locations.length} ${t.word("location", ctx.locations.length !== 1)}`} title={title}>
      <Panel title={t("{Location_plural} today")} bodyClassName="">
        <Table head={[t("{Location} ID"), "Name", "Time zone", ""]}>
          {ctx.locations.map((l) => (
            <tr key={l.id}>
              <Td mono>{l.code}</Td>
              <Td><span className="font-semibold">{l.name}</span></Td>
              <Td className="text-ink-2">{l.timeZone}</Td>
              <Td className="text-right">
                <form action={chooseLocationAction}>
                  <input type="hidden" name="location_id" value={l.id} />
                  <button type="submit" className="qd-btn qd-btn--ghost qd-btn--sm">Open</button>
                </form>
              </Td>
            </tr>
          ))}
        </Table>
      </Panel>
    </PageFrame>
  );
}
