import type { Metadata } from "next";
import Link from "next/link";
import { PhotoRow } from "@/components/profile/photo-row";
import { ProfileForm } from "@/components/profile/profile-form";
import { CodeMobileCard, type CodeMobile } from "@/components/profile/code-mobile-card";
import { TwoFactorCard, type MyTwoFactor } from "@/components/profile/two-factor-card";
import { PageFrame } from "@/components/shell/page-frame";
import { ActionButton } from "@/components/ui/action-button";
import { IdLine } from "@/components/ui/id-line";
import { Panel } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { phoneCodeOf } from "@/lib/context/types";
import { createT, formatText } from "@/lib/labels/format";
import { singleKeysAction } from "@/lib/people/keys-action";
import { landingNeed, landingOptions } from "@/lib/nav/landing";
import { MY_PROFILE_COLUMNS } from "@/lib/admin/profile-columns";
import { supabaseServer } from "@/lib/supabase/server";
import { phoneText } from "@/lib/print/phone-text";
import { describeUserAgent } from "@/lib/format/user-agent";
import { SessionList } from "@/components/sessions/session-list";
import { toSessionViews, type SessionRow } from "@/lib/sessions/view";
import { formatWhen } from "@/lib/time/clock";

interface SignInRow { at: string; method: "password" | "code" | "mobile_code"; ip: string | null; user_agent: string | null }

export const metadata: Metadata = { title: "My profile" };

/** My profile (template F, ux-spec §10.16). */
export default async function ProfilePage() {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const db = await supabaseServer();
  const [{ data: me }, { data: support }, { data: signIns }, { data: twoFactor }, { data: sessions }, { data: codeMobile }] = await Promise.all([
    db.from("users").select(MY_PROFILE_COLUMNS).eq("id", ctx.user.id).single(),
    db.from("entities").select("support_name, support_email, support_phone").single(),
    db.rpc("my_sign_ins"),
    db.rpc("my_two_factor"),
    db.rpc("my_sessions"),
    db.rpc("my_code_mobile"),
  ]);
  const recent = ((signIns as SignInRow[] | null) ?? []).slice(0, 10);
  const landing = (me?.landing_page as string | null | undefined) ?? null;
  const need = landing ? landingNeed(landing) : null;
  const startPage = !landing || !need ? "Chosen for you by your role"
    : need.record === "counter" ? t("Your {counter} workspace") : need.record === "hall" ? t("Your {hall} desk")
    : landingOptions(t, { counters: [], halls: [] }).find((o) => o.path === landing)?.label ?? landing;
  return (
    <PageFrame ctx={ctx} crumb="" title="My profile">
      <div className="grid grid-cols-1 gap-4 narrow:grid-cols-12">
        <Panel title="My profile" meta="Shown at the bottom of the menu" className="narrow:col-span-8">
          <PhotoRow url={ctx.user.avatarUrl} name={ctx.user.fullName} />
          {me ? (
            <ProfileForm
              me={me}
              countryCode={phoneCodeOf(ctx)}
              roleName={formatText(ctx.user.roleName, ctx.labels)}
              locationNames={ctx.locations.map((l) => `${l.code} ${l.name}`).join(", ")}
              locationWord={t("{Location_plural}")}
            />
          ) : null}
          {/* For support only (v8.1 §7.3): small, and never proof of who someone is. */}
          <div className="mt-5 flex flex-wrap gap-x-6 gap-y-1 border-t border-line pt-3">
            <IdLine label={t("{User} ID")} value={me?.user_number as string | null | undefined} />
            <IdLine label={t("{Organisation} ID")} value={ctx.organisation.orgNumber} />
          </div>
        </Panel>
        <Panel title="This device" className="narrow:col-span-4">
          <dl className="flex flex-col gap-3 text-table">
            <div><dt className="text-caption text-ink-3">Appearance</dt><dd>Switch to dark or light in the menu under your picture, at the top right; it follows you to every device.</dd></div>
            <div><dt className="text-caption text-ink-3">Menu</dt><dd>{ctx.user.singleKeys ? <>Press <kbd className="qd-kbd">[</kbd> to fold or open it.</> : "The button at the left of the top bar folds and opens it."}</dd></div>
            <div>
              <dt className="text-caption text-ink-3">Letter keys</dt>
              <dd className="flex flex-col items-start gap-2">
                <span>{ctx.user.singleKeys ? t("On: one letter, such as B to book a {token}, does its job at once.") : "Off: a letter pressed by accident does nothing. Enter and the arrow keys still work."} It follows you to every device.</span>
                <ActionButton action={singleKeysAction} fields={{ on: ctx.user.singleKeys ? "" : "1" }} testId="letter-keys">{ctx.user.singleKeys ? "Switch off letter keys" : "Switch on letter keys"}</ActionButton>
              </dd>
            </div>
            <div><dt className="text-caption text-ink-3">Clock</dt><dd>{t("{location} time", {})}, {ctx.clock.timeZone}</dd></div>
            <div><dt className="text-caption text-ink-3">Start page</dt><dd>{startPage}{landing ? <span className="block text-caption text-ink-3">Set by your administrator</span> : null}</dd></div>
            <div><dt className="text-caption text-ink-3">Password</dt><dd><Link href="/set-password" className="text-brand underline">Change my password</Link></dd></div>
          </dl>
        </Panel>
        <Panel title="Need help?" meta={t("Your {organisation}'s support desk")} id="help" className="scroll-mt-20 narrow:col-span-4 narrow:col-start-9">
          {support?.support_name ? (
            <dl className="flex flex-col gap-3 text-table" data-testid="support-contact">
              <div><dt className="text-caption text-ink-3">Name</dt><dd>{support.support_name}</dd></div>
              {support.support_email ? <div><dt className="text-caption text-ink-3">Email</dt><dd><a href={`mailto:${support.support_email}`} className="text-brand underline">{support.support_email}</a></dd></div> : null}
              {support.support_phone ? <div><dt className="text-caption text-ink-3">Phone</dt><dd><a href={`tel:${support.support_phone}`} className="figures text-brand underline">{phoneText(support.support_phone)}</a></dd></div> : null}
            </dl>
          ) : <p className="text-table text-ink-3">{t("Not set yet. Your super admin adds it in Settings, {Organisation}.")}</p>}
        </Panel>
        {twoFactor ? (
          <Panel title="Two-factor sign-in" meta="A second step after your password" className="scroll-mt-20 narrow:col-span-8" id="two-factor">
            <TwoFactorCard s={twoFactor as MyTwoFactor} />
          </Panel>
        ) : null}
        {(codeMobile as CodeMobile | null)?.available ? (
          <Panel title="Sign-in codes on your mobile" meta="By SMS or WhatsApp" className="narrow:col-span-8">
            <CodeMobileCard s={codeMobile as CodeMobile} />
          </Panel>
        ) : null}
        <Panel title="Signed-in devices" meta="Where you are signed in now. Sign out any device you do not recognise." className="narrow:col-span-8">
          <SessionList rows={toSessionViews(sessions as SessionRow[] | null, ctx.clock)} mode="own"
            empty="Only this device. Others show here after their next page load." />
        </Panel>
        <Panel title="Recent sign-ins" meta="Your last ten. Not you? Change your password." className="narrow:col-span-8">
          {recent.length ? (
            <ul className="flex flex-col divide-y divide-line text-table" data-testid="recent-sign-ins">
              {recent.map((s) => (
                <li key={s.at} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
                  <span className="figures">{formatWhen(s.at, ctx.clock)}</span>
                  <span className="text-ink-2">{describeUserAgent(s.user_agent)}{s.method === "code" ? " · emailed code" : s.method === "mobile_code" ? " · code on your mobile" : ""}</span>
                  <span className="figures text-caption text-ink-3">{s.ip || "Address unknown"}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-table text-ink-3">No sign-ins recorded yet. Your next sign-in will show here.</p>}
        </Panel>
      </div>
    </PageFrame>
  );
}
