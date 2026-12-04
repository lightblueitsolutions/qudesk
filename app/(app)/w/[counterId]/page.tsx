import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel, Table, Td } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { myCounters } from "@/lib/server/counters";
import { listProviders, listShifts } from "@/lib/server/setup-queries";

export async function generateMetadata({ params }: PageProps<"/w/[counterId]">): Promise<Metadata> {
  const { counterId } = await params;
  const ctx = await getShellContext();
  const c = ctx.currentLocation ? (await myCounters(ctx.currentLocation.id)).find((x) => x.id === counterId) : undefined;
  return { title: `${c?.name ?? "Workspace"} · ${ctx.organisation.name}` };
}

/**
 * Counter workspace (ux-spec §5.1 `/w/{counterId}`). Phase 2 shows the counter and today's
 * shifts on it; the big action and queue arrive with the event engine (phases 4 and 5).
 */
export default async function WorkspacePage({ params }: PageProps<"/w/[counterId]">) {
  const { counterId } = await params;
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const loc = ctx.currentLocation;
  if (!loc) notFound();
  const counter = (await myCounters(loc.id)).find((c) => c.id === counterId);
  if (!counter) notFound();
  const tz = loc.timeZone ?? ctx.clock.timeZone;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
  const [shifts, { rows: providers }] = await Promise.all([listShifts(loc.id, today, today), listProviders()]);
  const mine = shifts.filter((s) => s.counter_id === counter.id);
  const time = (iso: string) => new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: ctx.clock.timeFormat === "12h", timeZone: tz }).format(new Date(iso));
  return (
    <PageFrame ctx={ctx} crumb={t.word(`counter_type.${counter.type}` as Parameters<typeof t.word>[0])} title={counter.name}>
      <Panel title={t("Today's {shift_plural}")} meta={loc.name} bodyClassName="">
        <Table head={[t("{Provider}"), "From", "To", t("Limits (pre-book/{walk_in}/online)")]} empty={mine.length ? undefined : t("No {shift_plural} on this {counter} today.")}>
          {mine.map((s) => (
            <tr key={s.id}>
              <Td className="font-semibold">{providers.find((p) => p.id === s.provider_id)?.name ?? "—"}</Td>
              <Td mono>{time(s.starts_at)}</Td>
              <Td mono>{time(s.ends_at)}</Td>
              <Td mono>{[s.prebook_cap, s.walkin_cap, s.online_cap].map((x) => x ?? "–").join("/")}</Td>
            </tr>
          ))}
        </Table>
      </Panel>
    </PageFrame>
  );
}
