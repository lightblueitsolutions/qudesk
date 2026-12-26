import Link from "next/link";
import { Lock } from "lucide-react";
import type { ShellContext } from "@/lib/context/types";
import { createT } from "@/lib/labels/format";
import { aiActivity, aiConnections, aiPlanAllows } from "@/lib/ai/data";
import { formatWhen, type ActivityFilterValues } from "@/lib/ai/view";
import { AiActivityTable } from "@/components/ai/activity-table";
import { DisconnectButton } from "@/components/ai/ai-forms";
import { Table, Td } from "@/components/ui/panel";
import { supabaseServer } from "@/lib/supabase/server";
import { EmptyNote, RowActions, SettingsCard, SettingsPage } from "./layout";

/**
 * Rule Settings, General, AI Assistant, for the Super Admin (LBIT v6.1 §22.7): every connected
 * AI app with Disconnect and Disconnect all, and AI Activity for every {user}. There is no
 * organisation switch (owner, 13 Dec 2026): who may connect is the one "AI assistant (MCP)"
 * tick per role in Role Master, and each user switches it on for themselves. Every change here
 * is audited by the database.
 */
export async function AiAssistantSection({ ctx, filters }: { ctx: ShellContext; filters: ActivityFilterValues }) {
  const t = createT(ctx.labels);
  const can = (p: string) => ctx.user.isSuperAdmin || ctx.permissions.has(p);
  const manage = ctx.user.isSuperAdmin;
  const db = await supabaseServer();
  const [plan, conns, activity, { data: people }, { data: roles }] = await Promise.all([
    aiPlanAllows(), aiConnections(), aiActivity(true, filters),
    db.from("users").select("id, full_name").order("full_name").limit(1000),
    db.from("roles").select("id, name").is("deleted_at", null).order("name"),
  ]);
  const planOk = !plan.ok || plan.data;
  const rows = conns.ok ? conns.data : [];
  const acts = activity.ok ? activity.data : [];
  const apps = [...new Set([...rows.map((r) => r.ai_app), ...acts.map((a) => a.ai_app ?? "").filter(Boolean)])].sort();
  const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]).toString();

  return (
    <SettingsPage title="AI Assistant"
      description={t("{User_plural} can connect an AI assistant they already use (Claude, ChatGPT and others) to their own account. The AI can see and do only what that {user} can, and everything it does is recorded under their name.")}
      scope="Every change here is audited">
      <SettingsCard title="Who may connect">
        {planOk ? (
          <ol className="ml-5 list-decimal space-y-1 text-table text-ink-2" data-testid="ai-who-may-connect">
            <li>In <Link href="/settings/roles" className="text-brand underline">Role Master</Link>, open a role and tick <strong>AI assistant (MCP)</strong>. It is off for every role except Super Admin.</li>
            <li>{t("Each {user} on that role then switches it on for themselves in My profile, AI Assistant, and gets their own link.")}</li>
            <li>To stop it, untick the role. That disconnects everyone on the role at once.</li>
          </ol>
        ) : (
          <p className="flex items-center gap-2 text-table text-ink-2" data-testid="ai-plan-locked">
            <Lock aria-hidden className="size-4 shrink-0 text-ink-3" />Your plan does not include AI assistant access. To add it, ask about an upgrade from Settings, Subscription.
          </p>
        )}
        <p className="mt-3 text-caption text-ink-3">The AI never gets more than the person&rsquo;s role allows.</p>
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
                <Td mono nowrap>{formatWhen(r.connected_at, ctx.clock.timeZone)}</Td>
                <Td mono nowrap>{formatWhen(r.last_used_at, ctx.clock.timeZone)}</Td>
                <Td><RowActions>{r.user_id ? <Link href={`?user=${encodeURIComponent(r.user_id)}#ai-activity`} className="qd-btn qd-btn--ghost qd-btn--sm">View activity</Link> : null}{manage ? <DisconnectButton id={r.id} label="Disconnect" /> : null}</RowActions></Td>
              </tr>
            ))}
          </Table>
        ) : (
          <div className="p-4"><EmptyNote>No AI app is connected.</EmptyNote></div>
        )}
      </SettingsCard>

      <div id="ai-activity">
      <SettingsCard title="AI Activity" description={t("Everything done through any AI connection, by every {user}, newest first.")} flush>
        <AiActivityTable rows={acts} timeZone={ctx.clock.timeZone} filters={filters} apps={apps}
          people={((people ?? []) as { id: string; full_name: string }[]).map((p) => ({ id: p.id, name: p.full_name }))}
          roles={(roles ?? []) as { id: string; name: string }[]} personLabel={t("{User}")}
          exportHref={can("audit.export") ? `/api/ai-activity/export${qs ? `?${qs}` : ""}` : undefined} />
      </SettingsCard>
      </div>
    </SettingsPage>
  );
}
