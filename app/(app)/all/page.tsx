import type { Metadata } from "next";
import { chooseLocationAction } from "@/app/actions/admin";
import { PageFrame } from "@/components/shell/page-frame";
import { Forbidden } from "@/components/shell/forbidden";
import { Panel, Table, Td } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { formatCell } from "@/lib/reports/catalogue";
import { todaySummary, type TodaySummary } from "@/lib/server/report-queries";

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getShellContext();
  return { title: `${createT(ctx.labels)("All {location_plural}")} · ${ctx.organisation.name}` };
}

/**
 * All {location_plural} (ux-spec §10.0): every location side by side on today's figures,
 * on the same metric definitions as Today and the reports (04 5.1 Branch comparison).
 */
export default async function AllLocationsPage() {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const title = t("All {location_plural}");
  if (!ctx.user.isSuperAdmin && ctx.locations.length < 2) {
    return <PageFrame ctx={ctx} crumb={ctx.organisation.name} title={title}><Forbidden ctx={ctx} /></PageFrame>;
  }
  const canReports = ctx.user.isSuperAdmin || ctx.permissions.has("reports.view");
  const today = new Map<string, TodaySummary>();
  if (canReports) {
    const all = await Promise.all(ctx.locations.slice(0, 50).map(async (l) => [l.id, await todaySummary(l.id)] as const));
    for (const [id, r] of all) if (r.ok) today.set(id, r.data);
  }
  return (
    <PageFrame ctx={ctx} crumb={`${ctx.organisation.name} · ${ctx.locations.length} ${t.word("location", ctx.locations.length !== 1)}`} title={title}>
      <Panel title={t("{Location_plural} today")} bodyClassName="">
        <Table head={[t("{Location} ID"), "Name", "Time zone", ...(canReports ? [t("{Visit_plural}"), "Waiting", "Median wait", "Walked out", t("{Capture}")] : []), ""]}>
          {ctx.locations.map((l) => {
            const d = today.get(l.id);
            return (
            <tr key={l.id}>
              <Td mono>{l.code}</Td>
              <Td><span className="font-semibold">{l.name}</span></Td>
              <Td className="text-ink-2">{l.timeZone}</Td>
              {canReports ? (
                <>
                  <Td mono>{d ? d.visits : "—"}</Td>
                  <Td mono>{d ? d.waiting : "—"}</Td>
                  <Td mono>{d ? formatCell("min", d.median_wait_min) : "—"}</Td>
                  <Td mono>{d ? d.walked_out : "—"}</Td>
                  <Td mono>{d ? formatCell("pct", d.capture_pct) : "—"}</Td>
                </>
              ) : null}
              <Td className="text-right">
                <form action={chooseLocationAction}>
                  <input type="hidden" name="location_id" value={l.id} />
                  <button type="submit" className="qd-btn qd-btn--ghost qd-btn--sm">Open</button>
                </form>
              </Td>
            </tr>
            );
          })}
        </Table>
      </Panel>
    </PageFrame>
  );
}
