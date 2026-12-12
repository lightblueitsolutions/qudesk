import Link from "next/link";
import type { ShellContext } from "@/lib/context/types";
import { createT } from "@/lib/labels/format";
import { supabaseServer } from "@/lib/supabase/server";
import { SessionList } from "@/components/sessions/session-list";
import { toSessionViews, type SessionRow } from "@/lib/sessions/view";
import { SettingsCard, SettingsPage } from "./layout";
import { PeopleTabs } from "./people-tabs";

/**
 * Sessions (v6.1 §5.5, D-0201): every signed-in device in the {organisation}, or one
 * {user}'s, for the Super Admin. Tick and Sign out; the database ends the session and audits it.
 */
export async function SessionsSection({ ctx, userId }: { ctx: ShellContext; userId?: string }) {
  const t = createT(ctx.labels);
  const db = await supabaseServer();
  const { data } = await db.rpc("list_sessions", { p_user: userId ?? null });
  const rows = toSessionViews(data as SessionRow[] | null, ctx.clock.timeZone);
  const who = userId ? rows[0]?.userName : undefined;
  return (
    <SettingsPage title="Sessions"
      description={t("Where every {user} is signed in, one row per device. Signing a device out ends it on its next page load or save.")}
      scope="Every sign-out is audited">
      <PeopleTabs active="sessions" usersLabel={t("{User_plural}")} showSessions />
      <SettingsCard>
        {userId ? (
          <p className="mb-3 text-small text-ink-2">
            {who ? `Showing ${who} only. ` : ""}<Link href="/settings/users?view=sessions" className="text-brand underline">{t("Show every {user}")}</Link>
          </p>
        ) : null}
        <SessionList rows={rows} mode="admin" userColumn={userId ? undefined : t("{User}")} allFor={userId}
          empty={userId ? "No signed-in devices." : t("No {user} is signed in right now.")} />
      </SettingsCard>
    </SettingsPage>
  );
}
