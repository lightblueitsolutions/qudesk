import Link from "next/link";
import { Lock } from "lucide-react";
import type { ShellContext } from "@/lib/context/types";
import { createT } from "@/lib/labels/format";
import { aiActivity, aiAssistantSettings, aiConnections } from "@/lib/ai/data";
import { type ActivityFilterValues } from "@/lib/ai/view";
import { AiActivityTable } from "@/components/ai/activity-table";
import { AiSwitch, DisconnectButton } from "@/components/ai/ai-forms";
import { Table, Td } from "@/components/ui/panel";
import { allRows } from "@/lib/supabase/all-rows";
import { supabaseServer } from "@/lib/supabase/server";
import { EmptyNote, RowActions, SettingsCard, SettingsPage } from "./layout";
import { formatWhen } from "@/lib/time/clock";

/**
 * Rule Settings, General, AI Assistant (LBIT v6.1 §22.4): the organisation's switch (Off by
 * default), every connected AI app with Disconnect and Disconnect all, and AI Activity for
 * every {user} (§22.7). Every change here is audited by the database.
 */
export async function AiAssistantSection({ ctx, filters }: { ctx: ShellContext; filters: ActivityFilterValues }) {
  const t = createT(ctx.labels);
  const can = (p: string) => ctx.user.isSuperAdmin || ctx.permissions.has(p);
  const manage = can("ai_assistant.manage");
  const db = await supabaseServer();
  const [settings, conns, activity, people, { data: roles }] = await Promise.all([
    aiAssistantSettings(), aiConnections(), aiActivity(true, filters, ctx.clock.timeZone),
    allRows<{ id: string; full_name: string }>((a, b) => db.from("users").select("id, full_name").order("full_name").order("id").range(a, b)),
    db.from("roles").select("id, name").is("deleted_at", null).order("name"),
  ]);
  const on = settings.ok && settings.data.on;
  const planOk = !settings.ok || settings.data.plan_ok;
  const rows = conns.ok ? conns.data : [];
  const acts = activity.ok ? activity.data : [];
  const apps = [...new Set([...rows.map((r) => r.ai_app), ...acts.map((a) => a.ai_app ?? "").filter(Boolean)])].sort();
  const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]).toString();

  return (
    <SettingsPage title="AI Assistant"
      description={t("{User_plural} can connect an AI assistant they already use (Claude, ChatGPT and others) to their own account. The AI can see and do only what that {user} can, and everything it does is recorded under their name.")}
      scope="Every change here is audited">
      <SettingsCard title="AI assistant access">
        {planOk ? (
          <AiSwitch kind="tenant" checked={on} disabled={!manage} testId="ai-tenant-switch"
            label={t("Let {user_plural} connect an AI assistant")}
            help="Off by default. Turning it Off ends every connection at once; turning it back On does not bring them back." />
        ) : (
          <p className="flex items-center gap-2 text-table text-ink-2" data-testid="ai-plan-locked">
            <Lock aria-hidden className="size-4 shrink-0 text-ink-3" />Your plan does not include AI assistant access. To add it, ask about an upgrade from Settings, Subscription.
          </p>
        )}
        <p className="mt-3 text-caption text-ink-3">Which roles may connect is set per role in Role Master. The AI never gets more than the role allows.</p>
      </SettingsCard>

      <SettingsCard title="Connections" description={rows.length ? `${rows.length} connected` : undefined} flush
        actions={manage && rows.length ? <DisconnectButton scope="all" label="Disconnect all" tone="secondary" /> : undefined}>
        {rows.length ? (
          <Table head={[t("{User}"), "Role", "AI app", "Connected on", "Last used", ""]}>
            {rows.map((r) => (
              <tr key={r.id} data-testid="ai-connection-row">
                <Td>{r.user_name ?? "—"}</Td>
                <Td>{r.role_name ?? "—"}</Td>
                <Td>{r.ai_app}</Td>
                <Td mono nowrap>{formatWhen(r.connected_at, ctx.clock)}</Td>
                <Td mono nowrap>{r.last_used_at ? formatWhen(r.last_used_at, ctx.clock) : "Not yet"}</Td>
                <Td><RowActions>{r.user_id ? <Link href={`?user=${encodeURIComponent(r.user_id)}#ai-activity`} className="qd-btn qd-btn--ghost qd-btn--sm">View activity</Link> : null}{manage ? <DisconnectButton id={r.id} label="Disconnect" /> : null}</RowActions></Td>
              </tr>
            ))}
          </Table>
        ) : (
          <div className="p-4">{conns.ok ? <EmptyNote>No AI app is connected.</EmptyNote> : <p className="text-table text-bad" role="alert">The connections could not be read. Load the page again.</p>}</div>
        )}
      </SettingsCard>

      <div id="ai-activity">
      <SettingsCard title="AI Activity" description={t("Everything done through any AI connection, by every {user}, newest first.")} flush>
        <AiActivityTable rows={acts} failed={!activity.ok} clock={ctx.clock} filters={filters} apps={apps}
          people={people.map((p) => ({ id: p.id, name: p.full_name }))}
          roles={(roles ?? []) as { id: string; name: string }[]} personLabel={t("{User}")}
          exportHref={can("audit.export") ? `/api/ai-activity/export${qs ? `?${qs}` : ""}` : undefined} />
      </SettingsCard>
      </div>
    </SettingsPage>
  );
}
