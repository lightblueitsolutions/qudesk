import type { Metadata } from "next";
import Link from "next/link";
import { ProfileForm } from "@/components/profile/profile-form";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { createT, formatText } from "@/lib/labels/format";
import { landingNeed, landingOptions } from "@/lib/nav/landing";
import { supabaseServer } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "My profile" };

/** My profile (template F, ux-spec §10.16). */
export default async function ProfilePage() {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const db = await supabaseServer();
  const { data: me } = await db.from("users").select("full_name, employee_id, username, email, phone, landing_page").eq("id", ctx.user.id).single();
  const landing = (me?.landing_page as string | null | undefined) ?? null;
  const need = landing ? landingNeed(landing) : null;
  const startPage = !landing || !need ? "Chosen for you by your role"
    : need.record === "counter" ? t("Your {counter} workspace") : need.record === "hall" ? t("Your {hall} desk")
    : landingOptions(t, { counters: [], halls: [] }).find((o) => o.path === landing)?.label ?? landing;
  return (
    <PageFrame ctx={ctx} crumb={ctx.organisation.name} title="My profile">
      <div className="grid grid-cols-1 gap-4 narrow:grid-cols-12">
        <Panel title="My profile" meta="Shown at the bottom of the menu" className="narrow:col-span-8">
          {me ? (
            <ProfileForm
              me={me}
              countryCode={ctx.organisation.countryCode}
              roleName={formatText(ctx.user.roleName, ctx.labels)}
              locationNames={ctx.locations.map((l) => `${l.code} ${l.name}`).join(", ")}
              locationWord={t("{Location_plural}")}
            />
          ) : null}
        </Panel>
        <Panel title="This device" className="narrow:col-span-4">
          <dl className="flex flex-col gap-3 text-table">
            <div><dt className="text-caption text-ink-3">Appearance</dt><dd>Use the sun and moon switch in the top bar; it follows you to every device.</dd></div>
            <div><dt className="text-caption text-ink-3">Menu</dt><dd>Press <kbd className="qd-kbd">[</kbd> to collapse or expand.</dd></div>
            <div><dt className="text-caption text-ink-3">Clock</dt><dd>{t("{location} time", {})}, {ctx.clock.timeZone}</dd></div>
            <div><dt className="text-caption text-ink-3">Start page</dt><dd>{startPage}{landing ? <span className="block text-caption text-ink-3">Set by your administrator</span> : null}</dd></div>
            <div><dt className="text-caption text-ink-3">Password</dt><dd><Link href="/set-password" className="text-brand underline">Change my password</Link></dd></div>
          </dl>
        </Panel>
      </div>
    </PageFrame>
  );
}
