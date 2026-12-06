import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/shell/forbidden";
import { PageFrame } from "@/components/shell/page-frame";
import { Badge, Panel } from "@/components/ui/panel";
import { DisplayFrame, TestVoiceButton } from "@/components/tv/display-frame";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { listCounters, listDisplays } from "@/lib/server/setup-queries";
import { placeSuffix } from "@/lib/context/types";

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  return { title: `${t("{Counter_type.display} preview")}${placeSuffix(ctx)}` };
}

const LAYOUTS: Record<string, string> = {
  calls_next_five: "Current calls and the next five", columns_per_counter: "Two {counter_plural} side by side",
  calls_only: "Current calls only", pipeline_board: "{Counter_type.pipeline} board",
};
const LANGS: Record<string, string> = { en: "English", ml: "Malayalam" };

/**
 * Display preview inside the shell (ux-spec 10.8, routes `/displays/preview` and
 * `/displays/preview/{displayId}`): the chosen TV as the device renders it, plus its status.
 * With no id, the first display at the location is shown (D-0101).
 */
export default async function DisplayPreviewPage({ params }: PageProps<"/displays/preview/[[...displayId]]">) {
  const { displayId } = await params;
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const title = t("{Counter_type.display} preview");
  const loc = ctx.currentLocation;
  if (!loc || !(ctx.user.isSuperAdmin || ctx.permissions.has("displays.manage"))) {
    return <PageFrame ctx={ctx} crumb="" title={title}><Forbidden ctx={ctx} /></PageFrame>;
  }
  const [{ rows, counters: bound }, counters] = await Promise.all([listDisplays(loc.id), listCounters(loc.id)]);
  const counterName = new Map(counters.map((c) => [c.id, c.name]));
  const d = rows.find((r) => r.id === displayId?.[0]) ?? rows[0];
  const now = new Date().getTime();
  const age = d?.last_heartbeat_at ? Math.max(0, Math.round((now - new Date(d.last_heartbeat_at).getTime()) / 1000)) : null;
  const heartbeat = age === null ? "never" : age < 60 ? `${age} s ago` : age < 3600 ? `${Math.floor(age / 60)} min ago` : `${Math.floor(age / 3600)} h ago`;

  return (
    <PageFrame ctx={ctx} crumb={loc.name} title={title}>
      {rows.length > 1 ? (
        <nav className="flex flex-wrap gap-2" aria-label={t("{Counter_type.display_plural}")}>
          {rows.map((r) => (
            <Link key={r.id} href={`/displays/preview/${r.id}`} aria-current={r.id === d?.id ? "page" : undefined}
              className={`qd-btn qd-btn--sm ${r.id === d?.id ? "qd-btn--secondary" : "qd-btn--ghost"}`}>{r.name}</Link>
          ))}
        </nav>
      ) : null}
      {!d ? (
        <Panel title={t("No {counter_type.display_plural} yet.")}>
          <p className="p-4 text-body text-ink-2">
            {t("Add a {counter_type.display} in Settings, then pair the TV.")}{" "}
            <Link href="/settings/displays" className="underline">Settings</Link>
          </p>
        </Panel>
      ) : (
        <div className="grid gap-4 mid:grid-cols-[minmax(0,1fr)_280px]">
          <Panel title={d.name}>
            <div className="p-4"><DisplayFrame id={d.id} name={d.name} /></div>
          </Panel>
          <Panel title="Status">
            <div className="flex flex-col gap-4 p-4">
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-table">
                <dt className="text-ink-3">Pairing</dt><dd>{d.paired_at ? <Badge tone="ok">Paired</Badge> : <Badge>Not paired</Badge>}</dd>
                <dt className="text-ink-3">Heartbeat</dt><dd className="figures">{d.paired_at ? heartbeat : "—"}</dd>
                <dt className="text-ink-3">Shows</dt><dd>{(bound.get(d.id) ?? []).map((c) => counterName.get(c)).filter(Boolean).join(", ") || "—"}</dd>
                <dt className="text-ink-3">Layout</dt><dd>{t(LAYOUTS[d.layout] ?? d.layout)}</dd>
                <dt className="text-ink-3">Privacy</dt><dd>{d.privacy === "masked_names" ? "Masked names" : t("{Token} numbers only")}</dd>
                <dt className="text-ink-3">Voice</dt><dd>{(d.voice_languages?.length ? d.voice_languages : ["en", "ml"]).map((l) => LANGS[l] ?? l).join(", ")} · {d.voice_repeat}×</dd>
              </dl>
              <TestVoiceButton id={d.id} paired={Boolean(d.paired_at)} />
              <Link href="/settings/displays" className="qd-btn qd-btn--ghost">Pair, edit or unpair in Settings</Link>
            </div>
          </Panel>
        </div>
      )}
    </PageFrame>
  );
}
