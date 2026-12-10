import type { Metadata } from "next";
import Link from "next/link";
import { ProfileForm } from "@/components/profile/profile-form";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { phoneCodeOf } from "@/lib/context/types";
import { createT, formatText } from "@/lib/labels/format";
import { landingNeed, landingOptions } from "@/lib/nav/landing";
import { supabaseServer } from "@/lib/supabase/server";
import { phoneText } from "@/lib/print/phone-text";

export const metadata: Metadata = { title: "My profile" };

/** My profile (template F, ux-spec §10.16). */
export default async function ProfilePage() {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const db = await supabaseServer();
  const [{ data: me }, { data: support }] = await Promise.all([
    db.from("users").select("full_name, employee_id, username, email, phone, landing_page").eq("id", ctx.user.id).single(),
    db.from("entities").select("support_name, support_email, support_phone").single(),
  ]);
  const landing = (me?.landing_page as string | null | undefined) ?? null;
  const need = landing ? landingNeed(landing) : null;
  const startPage = !landing || !need ? "Chosen for you by your role"
    : need.record === "counter" ? t("Your {counter} workspace") : need.record === "hall" ? t("Your {hall} desk")
    : landingOptions(t, { counters: [], halls: [] }).find((o) => o.path === landing)?.label ?? landing;
  return (
    <PageFrame ctx={ctx} crumb="" title="My profile">
      <div className="grid grid-cols-1 gap-4 narrow:grid-cols-12">
        <Panel title="My profile" meta="Shown at the bottom of the menu" className="narrow:col-span-8">
          {me ? (
            <ProfileForm
              me={me}
              countryCode={phoneCodeOf(ctx)}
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
        <Panel title="Need help?" meta={t("Your {organisation}'s support contact")} className="narrow:col-span-4 narrow:col-start-9">
          {support?.support_name ? (
            <dl className="flex flex-col gap-3 text-table" data-testid="support-contact">
              <div><dt className="text-caption text-ink-3">Contact</dt><dd>{support.support_name}</dd></div>
              {support.support_email ? <div><dt className="text-caption text-ink-3">Email</dt><dd><a href={`mailto:${support.support_email}`} className="text-brand underline">{support.support_email}</a></dd></div> : null}
              {support.support_phone ? <div><dt className="text-caption text-ink-3">Phone</dt><dd><a href={`tel:${support.support_phone}`} className="figures text-brand underline">{phoneText(support.support_phone)}</a></dd></div> : null}
            </dl>
          ) : <p className="text-table text-ink-3">{t("Not set yet. Your super admin adds it in Settings, {Organisation}.")}</p>}
        </Panel>
      </div>
    </PageFrame>
  );
}
