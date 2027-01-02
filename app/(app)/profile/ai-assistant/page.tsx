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
import { formatWhen } from "@/lib/time/clock";

export const metadata: Metadata = { title: "AI Assistant" };

/**
 * My profile, AI Assistant (v8.1 §22.6, D-0420): the person's own switch, Off at the start, and only while it is On the
 * link with its steps, the connected AI apps and their own AI Activity. In the menu only when their role allows it and
 * their {organisation} may have it; whoever opens the address anyway reads why there is nothing.
 */
export default async function MyAiAssistantPage({ searchParams }: PageProps<"/profile/ai-assistant">) {
  const ctx = await getShellContext();
  const filters = filtersFrom(await searchParams);
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "www.qudesk.in";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const link = `${proto}://${host}${CONNECT_PATH}`;
  const [state, activity] = await Promise.all([myAiState(), aiActivity(false, filters, ctx.clock.timeZone)]);
  const s = state.ok ? state.data : null;
  const rows = s?.connections ?? [];
  const acts = activity.ok ? activity.data : [];
  // Nothing else is in the way than the person's own switch.
  const available = !!s && (s.refusal === null || s.refusal === "user_off");
  const on = available && s.user_on;
  const apps = [...new Set([...rows.map((r) => r.ai_app), ...acts.map((a) => a.ai_app ?? "").filter(Boolean)])].sort();

  return (
    <PageFrame ctx={ctx} crumb="My profile" title="AI Assistant">
      <div className="grid grid-cols-1 gap-4 narrow:grid-cols-12">
        <Panel title="My AI access" className="narrow:col-span-8">
          {available ? (
            <AiSwitch kind="my" checked={on} testId="ai-my-switch" label="My AI access"
              help={on ? "Switching it off disconnects every AI you connected." : "Switch it on to get your link and the steps to add it to your AI app."} />
          ) : (
            <p className="text-table text-ink-2" data-testid="ai-not-available" role={s ? undefined : "alert"}>
              {s ? refusalText(s.refusal) : "This page could not be read. Load it again."}
            </p>
          )}
        </Panel>

        {on ? <>
        <Panel title="Your link" className="narrow:col-span-8">
          <div className="flex flex-col gap-3 text-table">
            <div className="flex flex-wrap items-center gap-2">
              <code className="figures min-w-0 break-all rounded-control border border-line bg-sunken px-3 py-2" data-testid="ai-connect-link">{link}</code>
              <CopyButton value={link} label="Copy" />
            </div>
            <ol className="ml-5 list-decimal space-y-1 text-ink-2" data-testid="ai-connect-steps">
              <li>Copy the link.</li>
              <li>
                In your AI app, open its connector settings. In Claude: <strong>Customize</strong>, <strong>Connectors</strong>, <strong>Add</strong>, <strong>Add custom connector</strong>.
                In ChatGPT, on a computer: <strong>Plugins</strong>, the plus sign, <strong>Add custom MCP server</strong>.
              </li>
              <li>Paste the link. If it asks for a name, type QuDesk. Then save.</li>
              <li>Press <strong>Connect</strong>, sign in with your QuDesk login, and press <strong>Allow</strong>.</li>
              <li>Ask your AI app something about your work, for example &ldquo;How many are waiting now?&rdquo;</li>
            </ol>
          </div>
        </Panel>

        <p className="text-table text-ink-2 narrow:col-span-12" data-testid="ai-status">{statusLine(rows)}</p>

        <Panel title="Connected AI apps" className="narrow:col-span-8"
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
          ) : <p className="text-table text-ink-3">No AI app is connected.</p>}
        </Panel>

        <div id="activity" className="narrow:col-span-12">
          <Panel title="My AI Activity" meta="Everything done through your AI connections, newest first" bodyClassName="">
            <AiActivityTable rows={acts} failed={!activity.ok} clock={ctx.clock} filters={filters} apps={apps} />
          </Panel>
        </div>

        <p className="text-caption text-ink-3 narrow:col-span-12" data-testid="ai-bottom-line">
          Your AI assistant can see and do what you can in QuDesk. Everything it does is recorded under your name.
        </p>
        </> : null}
      </div>
    </PageFrame>
  );
}
