import { EVENTS } from "@/lib/notifications/events";
import { emailReady } from "@/lib/email/send";
import { phoneCodeOf, type ShellContext } from "@/lib/context/types";
import { createT, formatText } from "@/lib/labels/format";
import { PROVIDER_FIELDS, testProviderAllowed, type ProviderKey } from "@/lib/messaging/adapter";
import { isNewKind, CHANNEL_KINDS, type MessageKind } from "@/lib/messaging/templates";
import { listConnections, type ConnectionRow } from "@/lib/messaging/data";
import { messagingKey } from "@/lib/messaging/crypto";
import { problemText } from "@/lib/messaging/problems";
import { inboundAddress, inboundSecret } from "@/lib/messaging/replies";
import { siteUrl } from "@/lib/server/site-url";
import { formatWhen } from "@/lib/time/clock";
import { storedSettings } from "@/lib/admin/data";
import { SETTINGS } from "@/lib/settings/registry";
import { Badge } from "@/components/ui/panel";
import { CopyButton } from "./copy-button";
import { OptionalCard, SectionTabs, SettingsCard, SettingsPage } from "./layout";
import { ChannelsForm, NoticesForm, ChecklistForm, ConnectionForm } from "./messaging-forms";
import { SettingRow } from "./setting-row";

/**
 * Settings, Messaging (03 §14, ux-spec §10.15; a Rule Settings screen under v6 §8, D-0156):
 * connections with a test send and the DLT / Meta checklist, the channel for each automatic
 * message and the automatic-message switches. Message texts and the delivery log are on
 * Template Master (templates-section.tsx).
 */

const FIELD_LABELS: Record<string, string> = {
  authkey: "MSG91 auth key", access_token: "Access token (permanent)", phone_number_id: "Phone number ID", app_secret: "App secret, for replies", token: "Test token", // words-ok: API key names
};
const PROVIDER_LABELS: Record<ProviderKey, string> = { msg91: "MSG91", whatsapp_cloud: "WhatsApp Cloud API (Meta)", test: "Test (sends nothing)" };

const CHECKLIST: Record<"sms" | "whatsapp", { id: string; label: string }[]> = {
  sms: [
    { id: "dlt_entity", label: "Business registered on a DLT portal" },
    { id: "dlt_header", label: "Sender ID (header) approved on DLT" },
    { id: "dlt_templates", label: "Every message text approved on DLT" },
    { id: "msg91_flows", label: "A MSG91 flow made for each approved text, IDs entered in Template Master" },
    { id: "sms_replies", label: "A number that can receive replies (optional: a sender name like ABCDEF cannot)" },
  ],
  whatsapp: [
    { id: "meta_verified", label: "Meta business verification done" },
    { id: "wa_number", label: "Phone number added to the WhatsApp Business account" },
    { id: "wa_templates", label: "Every message approved as a template, names entered in Template Master" },
    { id: "wa_replies", label: "Replies passed on to QuDesk (optional: the address is below)" },
  ],
};

export function kindLabels(t: ReturnType<typeof createT>): Record<MessageKind, string> {
  return {
    booking_confirmation: t("{Booking} confirmation"),
    token_issued: t("{Token} number"),
    places_away: "You are X away",
    ready_for_pickup: t("{Ready}"),
    link_code: t("One-time code on {booking} links"),
    tv_offline: t("{Counter_type.display} offline, to managers"),
    staff_code: "Sign-in code for your team",
  };
}

/** What happens to a message without a channel. The others can still be sent with one tap. */
const OFF: Partial<Record<MessageKind, string>> = { link_code: "Any connected channel", staff_code: "Off (email only)" };

const tone = (s: string) => (s === "active" ? "ok" : s === "failed" ? "bad" : "warn") as "ok" | "bad" | "warn";

export async function MessagingSection({ ctx, view }: { ctx: ShellContext; view?: string }) {
  const t = createT(ctx.labels);
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const manage = can("messaging.manage");
  const [connections, stored] = await Promise.all([
    manage ? listConnections() : Promise.resolve([]),
    storedSettings(),
  ]);
  const conn = (ch: "sms" | "whatsapp") => connections.find((c) => c.channel === ch);
  const active = { sms: conn("sms")?.status === "active", whatsapp: conn("whatsapp")?.status === "active" };
  const stored1 = (key: string, level: string, scope: string | null) => stored.find((s) => s.key === key && s.level === level && (s.scope_id ?? null) === scope);
  const channelsRaw = stored1("messages.channels", "organisation", null)?.value;
  const channels = channelsRaw && typeof channelsRaw === "object" && !Array.isArray(channelsRaw) ? (channelsRaw as Record<string, string>) : {};
  const kinds = kindLabels(t);
  const anyActive = active.sms || active.whatsapp;
  const noticesRaw = stored1("notifications.channels", "organisation", null)?.value;
  const noticesOn = noticesRaw && typeof noticesRaw === "object" ? (noticesRaw as Record<string, unknown>) : {};
  const mobileHint = `${t(EVENTS.find((e) => e.mobile)!.label)}. It needs a mobile number on their account.`;
  const loc = ctx.currentLocation;
  const byChannel = view === "channel";

  const setting = (key: string, level: "organisation" | "location", scope: string | null) => {
    const def = SETTINGS.find((s) => s.key === key)!;
    const own = stored1(key, level, scope);
    const orgVal = level === "location" ? stored1(key, "organisation", null) : undefined;
    return (
      <SettingRow key={`${key}-${JSON.stringify(own?.value ?? null)}`} settingKey={key} title={formatText(def.title, ctx.labels)} type={def.type}
        level={level} scopeId={scope} value={own?.value ?? orgVal?.value ?? def.default} stored={!!own}
        source={own ? (level === "location" ? t("This {location}") : t.word("organisation")) : "Default"} canEdit={can(def.permission)} />
    );
  };
  // A switch whose message has no channel would do nothing, so its place says what to do first.
  const chosen = (k: MessageKind) => !manage || (channels[k] !== undefined && channels[k] !== "off");
  const choose = (k: MessageKind) => (
    <p className="border-b border-line px-4 py-3 text-table text-ink-2 last:border-0">{`${kinds[k]}: choose its channel above first.`}</p>
  );
  const providersFor = (ch: "sms" | "whatsapp") =>
    ([ch === "sms" ? "msg91" : "whatsapp_cloud", ...(testProviderAllowed() ? ["test"] : [])] as ProviderKey[])
      .map((p) => ({ id: p, label: PROVIDER_LABELS[p], fields: PROVIDER_FIELDS[p].map((f) => ({ ...f, label: FIELD_LABELS[f.key] ?? f.key })) }));

  const intro = t("Your own account: you paste its keys and pay the SMS or WhatsApp company directly. Keys are stored encrypted and never shown again.");

  return (
    <SettingsPage title="Messaging"
      description={t("How {person_plural} hear from you. wa.me taps and prints always work for free; automatic SMS or WhatsApp needs your own connection.")}
      scope="Every change is audited">
      {manage ? (["sms", "whatsapp"] as const).map((ch) => {
        const c = conn(ch);
        const name = ch === "sms" ? "SMS" : "WhatsApp";
        const form = <ConnectionForm channel={ch} providers={providersFor(ch)} sender={ch === "sms"} connected={!!c} countryCode={phoneCodeOf(ctx)} />;
        if (!c) {
          return (
            <OptionalCard key={ch} title={name} description="Not connected. Connect only if you want automatic messages on this channel.">
              <div className="flex flex-col gap-4">
                <div data-testid={`needed-${ch}`}>
                  <p className="mb-1 text-table font-semibold">What you need first</p>
                  <ul className="list-disc pl-5 text-table text-ink-2">{CHECKLIST[ch].map((i) => <li key={i.id}>{i.label}</li>)}</ul>
                </div>
                <p className="text-table text-ink-2">{intro}</p>
                {form}
              </div>
            </OptionalCard>
          );
        }
        return (
          <SettingsCard key={ch} title={name}
            description={`${PROVIDER_LABELS[c.provider as ProviderKey] ?? c.provider} · key ${c.key_hint}${c.sender_id ? ` · sender ${c.sender_id}` : ""}`}
            actions={<Badge tone={tone(c.status)}>{c.status === "active" ? "Connected" : c.status === "failed" ? "Test failed" : "Not tested"}</Badge>}>
            <div className="flex flex-col gap-4">
              {c.last_error ? <p className="text-table text-bad">Last test: {t(problemText(c.last_error))}</p> : null}
              <div>
                <p className="mb-2 text-caption font-semibold uppercase tracking-wide text-ink-3">{ch === "sms" ? "DLT checklist" : "Meta checklist"}</p>
                <ChecklistForm channel={ch} items={CHECKLIST[ch]} checked={c.checklist ?? {}} />
              </div>
              <Replies c={c} t={t} clock={ctx.clock} />
              <details className="group border-t border-line pt-3">
                <summary className="cursor-pointer list-none text-small font-semibold text-brand-text [&::-webkit-details-marker]:hidden">Replace the keys or send another test</summary>
                <div className="mt-3 flex flex-col gap-3">
                  <p className="text-table text-ink-2">{intro}</p>
                  {form}
                </div>
              </details>
            </div>
          </SettingsCard>
        );
      }) : null}

      {manage && !anyActive ? (
        <SettingsCard title="Automatic messages" description="Switched off: there is no connected account yet.">
          <p className="text-table text-ink-2" data-testid="nothing-connected">
            {t("Connect SMS or WhatsApp above first. Then you choose here which message goes by which channel. Until then your team sends each message with one tap in WhatsApp, or prints the {token}.")}
          </p>
        </SettingsCard>
      ) : null}

      {manage && anyActive ? (
        <SettingsCard title="Channels" description={t("Which channel each automatic message uses. A channel shows once it is connected.")} flush>
          {/* v6.1 §11.5: the same choices seen by message or by channel. */}
          <div className="px-4 pt-3">
            <SectionTabs label="Channels view" active={byChannel ? "channel" : "message"} tabs={[
              { id: "message", label: "By message", href: "/settings/messaging" },
              { id: "channel", label: "By channel", href: "/settings/messaging?view=channel" },
            ]} />
          </div>
          {byChannel ? <ChannelsByChannel kinds={kinds} value={channels} active={active} /> : (
            <ChannelsForm kinds={CHANNEL_KINDS.map((k) => ({ id: k, label: kinds[k], isNew: isNewKind(k, new Date()), off: OFF[k] }))} value={channels} active={active} canEdit={manage} />
          )}
        </SettingsCard>
      ) : null}

      {anyActive || !manage ? <SettingsCard title="Automatic messages" description={t("Quiet hours 9 PM to 8 AM {location} time; codes ignore them")} flush>
        {chosen("places_away") ? (loc ? <>{setting("messages.places_away_enabled", "location", loc.id)}{setting("messages.places_away_count", "location", loc.id)}</> : null) : choose("places_away")}
        {setting("booking_links.require_code", "organisation", null)}
      </SettingsCard> : null}

      <SettingsCard title="Notices to your team" description="The bell in the app always shows them, for 90 days. Security notices always go by email too.">
        <div className="flex flex-col gap-4" data-testid="team-notices">
          <NoticesForm on={noticesOn} canEdit={can("general_rules.manage")} ways={[
            ...(emailReady() ? [{ id: "email", label: "Email", hint: "Every notice in this list" }] : []),
            ...(active.sms ? [{ id: "sms", label: "SMS", hint: mobileHint }] : []),
            ...(active.whatsapp ? [{ id: "whatsapp", label: "WhatsApp", hint: mobileHint }] : []),
          ]} />
          <NoticeList t={t} />
        </div>
      </SettingsCard>
    </SettingsPage>
  );
}

/**
 * Where the SMS or WhatsApp company hands on replies, so that STOP works (D-0443). The desk and the booking
 * page promise STOP only once a reply has really come in on every connected channel.
 */
async function Replies({ c, t, clock }: { c: ConnectionRow; t: ReturnType<typeof createT>; clock: ShellContext["clock"] }) {
  let key: Buffer;
  try { key = messagingKey(); } catch { return null; }
  const rows = [
    { label: "Reply address", value: `${await siteUrl()}/api/replies/${inboundAddress(c.id, key)}` },
    ...(c.provider === "whatsapp_cloud" ? [{ label: "Verify token", value: inboundSecret(c.id, key) }] : []), // words-ok: the name Meta uses
  ];
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3" data-testid={`replies-${c.channel}`}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-table font-semibold">Replies and STOP</p>
        {c.inbound_at ? <Badge tone="ok">{`Last reply ${formatWhen(c.inbound_at, clock)}`}</Badge> : <Badge tone="warn">No reply received yet</Badge>}
      </div>
      <p className="text-table text-ink-2">
        {t(c.provider === "whatsapp_cloud"
          ? "In your Meta app, under WhatsApp, Configuration, enter this address and token and subscribe to messages. Save the app secret here too, or no reply is believed. Then send STOP from your own mobile to test it." // words-ok: the name Meta uses
          : "Give this address to your SMS company as the place where it sends replies. Then answer one of your messages with STOP from your own mobile to test it.")}
        {t(" Whoever replies STOP gets no automatic messages from then on. Only then does the consent text offer it to a {person}.")}
      </p>
      {rows.map((r) => (
        <div key={r.label} className="flex flex-wrap items-center gap-2 text-table">
          <span className="w-28 text-ink-3">{r.label}</span>
          <code className="min-w-0 flex-1 break-all rounded-sm bg-sunken px-2 py-1 font-mono text-caption">{r.value}</code>
          <CopyButton value={r.value} label={`Copy the ${r.label.toLowerCase()}`} />
        </div>
      ))}
    </div>
  );
}

/** Standard §11.3: every notice, and the ways it can go. */
function NoticeList({ t }: { t: ReturnType<typeof createT> }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-table">
        <thead><tr className="text-left text-caption text-ink-3"><th className="py-1 pr-3 font-semibold">Notice</th><th className="py-1 pr-3 font-semibold">Email</th><th className="py-1 font-semibold">SMS and WhatsApp</th></tr></thead>
        <tbody>
          {EVENTS.map((e) => (
            <tr key={e.key} className="border-t border-line"><td className="py-1.5 pr-3">{t(e.label)}</td><td className="py-1.5 pr-3">{e.security ? "Always" : "When switched on"}</td><td className="py-1.5">{e.mobile ? "When switched on" : "No"}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** v6.1 §11.5, By channel: each channel and the messages that use it. Changes are made By message. */
function ChannelsByChannel({ kinds, value, active }: {
  kinds: Record<MessageKind, string>; value: Record<string, string>; active: { sms: boolean; whatsapp: boolean };
}) {
  const groups = [
    { id: "sms", name: "SMS", state: active.sms ? "Connected" : "Not connected" },
    { id: "whatsapp", name: "WhatsApp", state: active.whatsapp ? "Connected" : "Not connected" },
    { id: "off", name: "wa.me tap only", state: "Always free" },
  ];
  return (
    <div className="flex flex-col" data-testid="channels-by-channel">
      {groups.map((g) => {
        const list = CHANNEL_KINDS.filter((k) => (value[k] ?? "off") === g.id);
        return (
          <div key={g.id} className="grid grid-cols-[12rem_minmax(0,1fr)] gap-3 border-b border-line px-4 py-3 last:border-0">
            <span className="flex flex-col">
              <span className="text-table font-semibold">{g.name}</span>
              <span className="text-caption text-ink-3">{g.state}</span>
            </span>
            <span className="text-table text-ink-2">{list.length ? list.map((k) => kinds[k]).join(", ") : "No messages"}</span>
          </div>
        );
      })}
    </div>
  );
}
