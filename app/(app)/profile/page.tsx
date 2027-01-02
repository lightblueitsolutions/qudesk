import type { Metadata } from "next";
import Link from "next/link";
import { PhotoRow } from "@/components/profile/photo-row";
import { ProfileForm } from "@/components/profile/profile-form";
import { CodeMobileCard, type CodeMobile } from "@/components/profile/code-mobile-card";
import { TwoFactorCard, type MyTwoFactor } from "@/components/profile/two-factor-card";
import { PageFrame } from "@/components/shell/page-frame";
import { ActionButton } from "@/components/ui/action-button";
import { IdLine } from "@/components/ui/id-line";
import { Panel, Table, Td } from "@/components/ui/panel";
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

  const device = (
    <Panel title="This device">
      <dl className="flex flex-col gap-3.5">
        <div><dt className="font-medium">Appearance</dt><dd className="text-small text-ink-3">Switch to dark or light in the menu under your picture, at the top right; it follows you to every device.</dd></div>
        <div><dt className="font-medium">Menu</dt><dd className="text-small text-ink-3">{ctx.user.singleKeys ? <>Press <kbd className="qd-kbd">[</kbd> to fold or open it.</> : "The button at the left of the top bar folds and opens it."}</dd></div>
        <div className="grid items-center gap-x-4 gap-y-2 tablet:grid-cols-[minmax(0,1fr)_auto] tablet:gap-y-0">
          <dt className="font-medium">Letter keys</dt>
          <dd className="text-small text-ink-3 tablet:row-start-2">{ctx.user.singleKeys ? t("On: one letter, such as B to book a {token}, does its job at once.") : "Off: a letter pressed by accident does nothing. Enter and the arrow keys still work."} It follows you to every device.</dd>
          <dd className="tablet:col-start-2 tablet:row-span-2 tablet:row-start-1"><ActionButton action={singleKeysAction} fields={{ on: ctx.user.singleKeys ? "" : "1" }} testId="letter-keys">{ctx.user.singleKeys ? "Switch off letter keys" : "Switch on letter keys"}</ActionButton></dd>
        </div>
        <div><dt className="font-medium">Clock</dt><dd className="text-small text-ink-3">{t("{location} time", {})}, {ctx.clock.timeZone}</dd></div>
        <div><dt className="font-medium">Start page</dt><dd className="text-small text-ink-3">{startPage}{landing ? ". Set by your administrator" : null}</dd></div>
        <div className="flex flex-wrap items-center justify-between gap-2"><dt className="font-medium">Password</dt><dd><Link href="/set-password" className="qd-btn qd-btn--secondary qd-btn--sm">Change my password</Link></dd></div>
      </dl>
    </Panel>
  );
  const help = (
    <Panel title="Need help?" meta={t("Your {organisation}'s support desk")} id="help" className="scroll-mt-20" foot={<span className="text-small text-ink-3">Built by LIGHT BLUE IT SOLUTIONS</span>}>
      {support?.support_name ? (
        <div data-testid="support-contact">
          <p className="font-medium">{support.support_name}</p>
          <p className="flex flex-wrap gap-x-2 text-ink-3">
            {support.support_email ? <a href={`mailto:${support.support_email}`} className="text-brand-text hover:underline">{support.support_email}</a> : null}
            {support.support_email && support.support_phone ? <span aria-hidden>·</span> : null}
            {support.support_phone ? <a href={`tel:${support.support_phone}`} className="figures text-brand-text hover:underline">{phoneText(support.support_phone)}</a> : null}
          </p>
        </div>
      ) : <p className="text-ink-3">{t("Not set yet. Your super admin adds it in Settings, {Organisation}.")}</p>}
    </Panel>
  );
  const second = twoFactor ? (
    <Panel title="Two-factor sign-in" meta="A second step after your password" className="scroll-mt-20" id="two-factor">
      <TwoFactorCard s={twoFactor as MyTwoFactor} />
    </Panel>
  ) : null;
  const codes = (codeMobile as CodeMobile | null)?.available ? (
    <Panel title="Sign-in codes on your mobile" meta="By SMS or WhatsApp"><CodeMobileCard s={codeMobile as CodeMobile} /></Panel>
  ) : null;
  const devices = (
    <Panel title="Signed-in devices" meta="Where you are signed in now. Sign out any device you do not recognise.">
      <SessionList rows={toSessionViews(sessions as SessionRow[] | null, ctx.clock)} mode="own"
        empty="Only this device. Others show here after their next page load." />
    </Panel>
  );
  const signInList = (
    <Panel title="Recent sign-ins" meta="Your last ten. Not you? Change your password." bodyClassName={recent.length ? "p-0" : undefined}>
      {recent.length ? (
        <Table head={["When", "Device", "Address"]} testId="recent-sign-ins">
          {recent.map((s) => (
            <tr key={s.at}>
              <Td mono>{formatWhen(s.at, ctx.clock)}</Td>
              <Td>{describeUserAgent(s.user_agent)}{s.method === "code" ? " · emailed code" : s.method === "mobile_code" ? " · code on your mobile" : ""}</Td>
              <Td mono className="text-ink-3">{s.ip || "Address unknown"}</Td>
            </tr>
          ))}
        </Table>
      ) : <p className="text-ink-3">No sign-ins recorded yet. Your next sign-in will show here.</p>}
    </Panel>
  );
  return (
    <PageFrame ctx={ctx} crumb="" title="My profile">
      {me ? (
        <ProfileForm
          me={me}
          countryCode={phoneCodeOf(ctx)}
          roleName={formatText(ctx.user.roleName, ctx.labels)}
          locationNames={ctx.locations.map((l) => `${l.code} ${l.name}`).join(", ")}
          locationWord={t("{Location_plural}")}
          photo={<PhotoRow url={ctx.user.avatarUrl} name={ctx.user.fullName} />}
          ids={/* For support only (v8.1 §7.3): small, and never proof of who someone is. */
            <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1">
              <IdLine label={t("{User} ID")} value={me.user_number as string | null | undefined} />
              <IdLine label={t("{Organisation} ID")} value={ctx.organisation.orgNumber} />
            </div>}
          left={<>{second}{codes}</>}
          right={<>{device}{help}{devices}{signInList}</>}
        />
      ) : <div className="flex flex-col gap-4">{second}{codes}{device}{help}{devices}{signInList}</div>}
    </PageFrame>
  );
}
