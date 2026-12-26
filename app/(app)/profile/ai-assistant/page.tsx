import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { AiActivityTable } from "@/components/ai/activity-table";
import { AiSwitch, DisconnectButton } from "@/components/ai/ai-forms";
import { CopyButton } from "@/components/settings/copy-button";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel } from "@/components/ui/panel";
import { aiActivity, filtersFrom, myAiState } from "@/lib/ai/data";
import { CONNECT_PATH, formatWhen, refusalText, statusLine } from "@/lib/ai/view";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";

export const metadata: Metadata = { title: "AI Assistant" };

/**
 * My profile, AI Assistant (LBIT v6.1 §22.6, D-0218, D-0248): the user's own switch (Off by
 * default), and only once it is On the link to paste into an AI app with numbered steps; every
 * connected AI app with Disconnect, and the user's own AI Activity. Shown in the profile menu
 * only when the user's role has the "AI assistant (MCP)" tick in Role Master and the plan
 * includes it; opening the address otherwise shows why it is not available.
 */
export default async function MyAiAssistantPage({ searchParams }: PageProps<"/profile/ai-assistant">) {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const filters = filtersFrom(await searchParams);
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "www.qudesk.in";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const link = `${proto}://${host}${CONNECT_PATH}`;
  const [state, activity] = await Promise.all([myAiState(), aiActivity(false, filters)]);
  const s = state.ok ? state.data : null;
  const rows = s?.connections ?? [];
  const acts = activity.ok ? activity.data : [];
  const available = !!s && s.plan_ok && s.role_ok;
  const switchedOn = available && !!s?.user_on;
  const apps = [...new Set([...rows.map((r) => r.ai_app), ...acts.map((a) => a.ai_app ?? "").filter(Boolean)])].sort();

  return (
    <PageFrame ctx={ctx} crumb="My profile" title="AI Assistant">
      <div className="grid grid-cols-1 gap-4 narrow:grid-cols-12">
        <Panel title="AI Assistant" meta={available ? statusLine(rows) : "Not available"} className="narrow:col-span-8">
          <div className="flex flex-col gap-4 text-table">
            <p className="text-ink-2" data-testid="ai-status">
              {available ? statusLine(rows) : refusalText(s?.refusal ?? (s && !s.role_ok ? "role_off" : "plan"))}
            </p>
            {available ? (
              <AiSwitch kind="my" checked={!!s?.user_on} testId="ai-my-switch" label="Use an AI assistant"
                help={switchedOn
                  ? "Switch Off to stop every AI app at once. Switching On again does not reconnect them."
                  : "Off. Switch it on to get your link and the steps to add it to your AI app."} />
            ) : null}
          </div>
        </Panel>

        {switchedOn ? (
          <Panel title="Connect an AI app" meta="Add this link to your AI app as a custom connector" className="narrow:col-span-8">
            <div className="flex flex-col gap-3 text-table">
              <div className="flex flex-wrap items-center gap-2">
                <code className="figures min-w-0 break-all rounded-control border border-line bg-sunken px-3 py-2" data-testid="ai-connect-link">{link}</code>
                <CopyButton value={link} label="Copy the link" />
              </div>
              <ol className="ml-5 list-decimal space-y-1 text-ink-2" data-testid="ai-connect-steps">
                <li>Press <strong>Copy the link</strong>.</li>
                <li>In Claude, open Settings, then Connectors, then <strong>Add custom connector</strong>. In ChatGPT, open Settings, then Connectors (turn on developer mode), then <strong>Create</strong>.</li>
                <li>Give it a name, for example QuDesk, paste the link and save.</li>
                <li>Press <strong>Connect</strong>. Sign in with your QuDesk login when asked, then press <strong>Allow</strong>.</li>
                <li>Go back to the AI app and ask it something, for example &ldquo;How many are waiting now?&rdquo;</li>
              </ol>
            </div>
          </Panel>
        ) : null}

        <Panel title="Connected AI apps" meta={rows.length ? `${rows.length} connected` : undefined} className="narrow:col-span-8"
          actions={rows.length ? <DisconnectButton scope="mine" label="Disconnect all" /> : undefined}>
          {rows.length ? (
            <ul className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
              {rows.map((r) => (
                <li key={r.id} className="flex flex-col gap-2 rounded-panel border border-line p-3" data-testid="my-ai-connection">
                  <p className="text-body font-semibold text-ink">{r.ai_app}</p>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-caption">
                    <dt className="text-ink-3">Connected on</dt><dd className="figures">{formatWhen(r.connected_at, ctx.clock.timeZone)}</dd>
                    <dt className="text-ink-3">Last used</dt><dd className="figures">{formatWhen(r.last_used_at, ctx.clock.timeZone)}</dd>
                    <dt className="text-ink-3">Actions, last 7 days</dt><dd className="figures">{r.actions_7d ?? 0}</dd>
                  </dl>
                  <div className="flex flex-wrap items-center gap-2">
                    <DisconnectButton id={r.id} label="Disconnect" />
                    <Link href={`/profile/ai-assistant?ai_app=${encodeURIComponent(r.ai_app)}#activity`} className="qd-btn qd-btn--ghost qd-btn--sm">View activity</Link>
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="text-table text-ink-3">No AI app is connected.</p>}
        </Panel>

        <div id="activity" className="narrow:col-span-12">
          <Panel title="My AI Activity" meta="Everything done through your AI connections, newest first" bodyClassName="">
            <AiActivityTable rows={acts} timeZone={ctx.clock.timeZone} filters={filters} apps={apps} />
          </Panel>
        </div>

        <p className="text-caption text-ink-3 narrow:col-span-12" data-testid="ai-bottom-line">
          {t("Your AI assistant can see and do what you can in QuDesk. Everything it does is recorded under your name.")}
        </p>
      </div>
    </PageFrame>
  );
}
