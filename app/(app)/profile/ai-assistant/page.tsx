import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { AiActivityTable } from "@/components/ai/activity-table";
import { AiSwitch, DisconnectButton } from "@/components/ai/ai-forms";
import { CopyButton } from "@/components/settings/copy-button";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel } from "@/components/ui/panel";
import { aiActivity, filtersFrom, myAiState } from "@/lib/ai/data";
import { CONNECT_PATH, refusalText, statusLine } from "@/lib/ai/view";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { formatWhen } from "@/lib/time/clock";

export const metadata: Metadata = { title: "AI Assistant" };

/**
 * My profile, AI Assistant (LBIT v6.1 §22.6, D-0218): the user's own status, My AI access
 * switch, the link to paste into an AI app with short steps, every connected AI app with
 * Disconnect, and the user's own AI Activity. Shown in the profile menu only when the
 * organisation switch is On and the user's role allows it; opening the address otherwise
 * shows why it is not available.
 */
export default async function MyAiAssistantPage({ searchParams }: PageProps<"/profile/ai-assistant">) {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const filters = filtersFrom(await searchParams);
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "www.qudesk.in";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const link = `${proto}://${host}${CONNECT_PATH}`;
  const [state, activity] = await Promise.all([myAiState(), aiActivity(false, filters, ctx.clock.timeZone)]);
  const s = state.ok ? state.data : null;
  const rows = s?.connections ?? [];
  const acts = activity.ok ? activity.data : [];
  const available = !!s && s.tenant_on && s.plan_ok && s.role_ok;
  const apps = [...new Set([...rows.map((r) => r.ai_app), ...acts.map((a) => a.ai_app ?? "").filter(Boolean)])].sort();

  return (
    <PageFrame ctx={ctx} crumb="My profile" title="AI Assistant">
      <div className="grid grid-cols-1 gap-4 narrow:grid-cols-12">
        <Panel title="AI Assistant" meta={available ? statusLine(rows) : "Not available"} className="narrow:col-span-8">
          <div className="flex flex-col gap-4 text-table">
            <p className="text-ink-2" data-testid="ai-status">
              {available ? statusLine(rows) : refusalText(s?.refusal ?? (s && !s.tenant_on ? "tenant_off" : s && !s.role_ok ? "role_off" : "plan"))}
            </p>
            {available ? (
              <AiSwitch kind="my" checked={!!s?.user_on} testId="ai-my-switch" label="My AI access"
                help="Switch Off to stop every AI app at once. Switching On again does not reconnect them." />
            ) : null}
          </div>
        </Panel>

        {available ? (
          <Panel title="Connect an AI app" meta="Paste this link into your AI app" className="narrow:col-span-8">
            <div className="flex flex-col gap-3 text-table">
              <div className="flex flex-wrap items-center gap-2">
                <code className="figures min-w-0 break-all rounded-control border border-line bg-sunken px-3 py-2" data-testid="ai-connect-link">{link}</code>
                <CopyButton value={link} label="Copy the link" />
              </div>
              <ol className="ml-5 list-decimal space-y-1 text-ink-2">
                <li>In Claude: Settings, Connectors, Add custom connector. In ChatGPT: Settings, Connectors (developer mode), Create.</li>
                <li>Paste the link above and save.</li>
                <li>{t("Sign in with your {organisation} account when asked, then press Allow.")}</li>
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
                    <dt className="text-ink-3">Connected on</dt><dd className="figures">{formatWhen(r.connected_at, ctx.clock)}</dd>
                    <dt className="text-ink-3">Last used</dt><dd className="figures">{r.last_used_at ? formatWhen(r.last_used_at, ctx.clock) : "Not yet"}</dd>
                    <dt className="text-ink-3">Actions, last 7 days</dt><dd className="figures">{r.actions_7d ?? 0}</dd>
                  </dl>
                  <div className="flex flex-wrap items-center gap-2">
                    <DisconnectButton id={r.id} label="Disconnect" />
                    <Link href={`/profile/ai-assistant?ai_app=${encodeURIComponent(r.ai_app)}#activity`} className="qd-btn qd-btn--ghost qd-btn--sm">View activity</Link>
                  </div>
                </li>
              ))}
            </ul>
          ) : s ? <p className="text-table text-ink-3">No AI app is connected.</p> : <p className="text-table text-bad" role="alert">Your connections could not be read. Load the page again.</p>}
        </Panel>

        <div id="activity" className="narrow:col-span-12">
          <Panel title="My AI Activity" meta="Everything done through your AI connections, newest first" bodyClassName="">
            <AiActivityTable rows={acts} failed={!activity.ok} clock={ctx.clock} filters={filters} apps={apps} />
          </Panel>
        </div>

        <p className="text-caption text-ink-3 narrow:col-span-12" data-testid="ai-bottom-line">
          {t("Your AI assistant can see and do what you can in QuDesk. Everything it does is recorded under your name.")}
        </p>
      </div>
    </PageFrame>
  );
}
