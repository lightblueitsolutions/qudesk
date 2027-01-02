import type { Metadata } from "next";
import { Monitor } from "lucide-react";
import Link from "next/link";
import { toAllowedPage } from "@/lib/nav/allowed";
import { PageFrame } from "@/components/shell/page-frame";
import { Badge, Panel } from "@/components/ui/panel";
import { DisplayFrame, TestVoiceButton } from "@/components/tv/display-frame";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { listCounters, listDisplays } from "@/lib/setup/data";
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
  if (!loc || !(ctx.user.isSuperAdmin || ctx.permissions.has("displays.manage"))) toAllowedPage(ctx);
  const [{ rows, counters: bound }, counters] = await Promise.all([listDisplays(loc.id), listCounters(loc.id)]);
  const counterName = new Map(counters.map((c) => [c.id, c.name]));
  const d = rows.find((r) => r.id === displayId?.[0]) ?? rows[0];
  const now = new Date().getTime();
  const age = d?.last_heartbeat_at ? Math.max(0, Math.round((now - new Date(d.last_heartbeat_at).getTime()) / 1000)) : null;
  const heartbeat = age === null ? "never" : age < 60 ? `${age} s ago` : age < 3600 ? `${Math.floor(age / 60)} min ago` : `${Math.floor(age / 3600)} h ago`;

  return (
    <PageFrame ctx={ctx} crumb={loc.name} title={title}>
      {!d ? (
        <div className="flex flex-col items-center gap-3 px-5 py-9 text-center text-ink-3">
          <Monitor size={26} strokeWidth={1.5} aria-hidden />
          <p><b className="font-semibold text-ink">{t("No {counter_type.display_plural} yet.")}</b><br />{t("Add a {counter_type.display} in Settings, then pair the TV.")}</p>
          <Link href="/settings/displays" className="qd-btn qd-btn--secondary">Settings</Link>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-start gap-2">
            {rows.length > 1 ? (
              <nav className="qd-seg" aria-label={t("{Counter_type.display_plural}")}>
                {rows.map((r) => <Link key={r.id} href={`/displays/preview/${r.id}`} aria-current={r.id === d.id ? "page" : undefined}>{r.name}</Link>)}
              </nav>
            ) : null}
            <span className="flex-1" />
            <TestVoiceButton id={d.id} paired={Boolean(d.paired_at)} />
          </div>
          <div className="grid items-start gap-4 mid:grid-cols-[minmax(0,1fr)_320px]">
            <DisplayFrame id={d.id} name={d.name} />
            <Panel title={d.name} foot={<Link href="/settings/displays" className="font-medium text-brand-text hover:underline">Pair, edit or unpair in Settings</Link>}>
              <dl>
                {([
                  ["Pairing", d.paired_at ? <Badge key="p" tone="ok">Paired</Badge> : <Badge key="p">Not paired</Badge>],
                  ["Heartbeat", <span key="h" className="figures">{d.paired_at ? heartbeat : "—"}</span>],
                  ["Shows", (bound.get(d.id) ?? []).map((c) => counterName.get(c)).filter(Boolean).join(", ") || "—"],
                  ["Layout", t(LAYOUTS[d.layout] ?? d.layout)],
                  ["Privacy", d.privacy === "masked_names" ? "Masked names" : t("{Token} numbers only")],
                  ["Voice", <>{(d.voice_languages?.length ? d.voice_languages : ["en", "ml"]).map((l) => LANGS[l] ?? l).join(", ")} · {d.voice_repeat}×</>],
                ] as [string, React.ReactNode][]).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-4 border-t border-line py-1.75"><dt className="text-ink-3">{k}</dt><dd className="text-right">{v}</dd></div>
                ))}
              </dl>
            </Panel>
          </div>
        </>
      )}
    </PageFrame>
  );
}
