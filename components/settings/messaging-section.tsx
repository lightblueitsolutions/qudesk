import { phoneCodeOf, type ShellContext } from "@/lib/context/types";
import { createT, formatText } from "@/lib/labels/format";
import { PROVIDER_FIELDS, testProviderAllowed, type ProviderKey } from "@/lib/messaging/adapter";
import { MESSAGE_KINDS, PROVIDED_MESSAGES, templateFields, type MessageKind } from "@/lib/messaging/templates";
import { listConnections, listMessageTemplates, outboxLog } from "@/lib/server/messaging-queries";
import { storedSettings } from "@/lib/server/queries";
import { SETTINGS } from "@/lib/settings/registry";
import { Badge, Table, Td } from "@/components/ui/panel";
import { OptionalCard, SettingsCard, SettingsPage } from "./layout";
import { ChannelsForm, ChecklistForm, ConnectionForm, TemplateForm } from "./messaging-forms";
import { SettingRow } from "./setting-row";

/**
 * Settings, Messaging (03 §14, ux-spec §10.15): connections with a test send and the
 * DLT / Meta checklist, the channel for each automatic message, the automatic-message
 * switches, templates per visitor language with template IDs, and the delivery log.
 */

const FIELD_LABELS: Record<string, string> = {
  authkey: "MSG91 auth key", access_token: "Access token (permanent)", phone_number_id: "Phone number ID", token: "Test token", // words-ok: API key names
};
const PROVIDER_LABELS: Record<ProviderKey, string> = { msg91: "MSG91", whatsapp_cloud: "WhatsApp Cloud API (Meta)", test: "Test (sends nothing)" };

const CHECKLIST: Record<"sms" | "whatsapp", { id: string; label: string }[]> = {
  sms: [
    { id: "dlt_entity", label: "Business registered on a DLT portal" },
    { id: "dlt_header", label: "Sender ID (header) approved on DLT" },
    { id: "dlt_templates", label: "Every message text approved on DLT" },
    { id: "msg91_flows", label: "A MSG91 flow made for each approved text, IDs entered below" },
  ],
  whatsapp: [
    { id: "meta_verified", label: "Meta business verification done" },
    { id: "wa_number", label: "Phone number added to the WhatsApp Business account" },
    { id: "wa_templates", label: "Every message approved as a template, names entered below" },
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
  };
}

const tone = (s: string) => (s === "active" ? "ok" : s === "failed" ? "bad" : "warn") as "ok" | "bad" | "warn";
const when = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "—");

export async function MessagingSection({ ctx }: { ctx: ShellContext }) {
  const t = createT(ctx.labels);
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const manage = can("messaging.manage");
  const [connections, templates, log, stored] = await Promise.all([
    manage ? listConnections() : Promise.resolve([]),
    listMessageTemplates(),
    manage ? outboxLog(100) : Promise.resolve([]),
    storedSettings(),
  ]);
  const conn = (ch: "sms" | "whatsapp") => connections.find((c) => c.channel === ch);
  const active = { sms: conn("sms")?.status === "active", whatsapp: conn("whatsapp")?.status === "active" };
  const stored1 = (key: string, level: string, scope: string | null) => stored.find((s) => s.key === key && s.level === level && (s.scope_id ?? null) === scope);
  const channelsRaw = stored1("messages.channels", "organisation", null)?.value;
  const channels = channelsRaw && typeof channelsRaw === "object" && !Array.isArray(channelsRaw) ? (channelsRaw as Record<string, string>) : {};
  const kinds = kindLabels(t);
  const loc = ctx.currentLocation;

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
              {c.last_error ? <p className="text-table text-bad">Last test: {c.last_error}</p> : null}
              <div>
                <p className="mb-2 text-caption font-semibold uppercase tracking-wide text-ink-3">{ch === "sms" ? "DLT checklist" : "Meta checklist"}</p>
                <ChecklistForm channel={ch} items={CHECKLIST[ch]} checked={c.checklist ?? {}} />
              </div>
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

      {manage ? (
        <SettingsCard title="Channels" description={t("Which channel each automatic message uses. A channel shows once it is connected.")} flush>
          <ChannelsForm kinds={MESSAGE_KINDS.map((k) => ({ id: k, label: kinds[k] }))} value={channels} active={active} canEdit={manage} />
        </SettingsCard>
      ) : null}

      <SettingsCard title="Automatic messages" description={t("Quiet hours 9 PM to 8 AM {location} time; codes ignore them")} flush>
        {loc ? setting("messages.places_away_enabled", "location", loc.id) : null}
        {loc ? setting("messages.places_away_count", "location", loc.id) : null}
        {setting("booking_links.require_code", "organisation", null)}
      </SettingsCard>

      <OptionalCard title="Message texts" badge="Advanced" description={t("One per message and {person} language. Leave a text empty to use the provided one.")} flush>
        {MESSAGE_KINDS.map((k) => (
          <div key={k} className="grid grid-cols-1 gap-3 border-b border-line px-4 py-4 last:border-0 desktop:grid-cols-[12rem_minmax(0,1fr)_minmax(0,1fr)]">
            <p className="text-table font-semibold">{kinds[k]}</p>
            {(["en", "ml"] as const).map((lang) => {
              const row = templates.find((x) => x.kind === k && x.language === lang);
              const settingKey = lang === "en" ? (k === "booking_confirmation" ? "messages.booking_reference_template" : k === "token_issued" ? "messages.token_template" : null) : null;
              const fromSetting = settingKey ? stored1(settingKey, "organisation", null)?.value : null;
              const body = settingKey ? (typeof fromSetting === "string" && fromSetting !== "provided" ? fromSetting : "") : row?.body ?? "";
              const provided = formatText(PROVIDED_MESSAGES[k][lang].replace(/\{\{/g, "[").replace(/\}\}/g, "]"), ctx.labels);
              return (
                <div key={lang} className="flex min-w-0 flex-col gap-1">
                  <span className="text-caption font-semibold text-ink-3">{lang === "en" ? "English" : "മലയാളം"}</span>
                  <TemplateForm kind={k} language={lang} body={body} provided={provided} templateId={row?.provider_template_id ?? ""}
                    fields={templateFields(body || PROVIDED_MESSAGES[k][lang]).join(", ")} canEdit={can("templates.manage")} />
                </div>
              );
            })}
          </div>
        ))}
      </OptionalCard>

      {manage ? (
        <OptionalCard title="Delivery log" badge={`${log.length} recent`} description="The last 100 automatic messages. Numbers and names are never shown here." flush>
          <Table head={["Queued", "Message", "Status", "Tries", "Sent"]} empty={log.length ? undefined : "Nothing sent yet."}>
            {log.map((r) => (
              <tr key={r.id}>
                <Td mono>{when(r.created_at)}</Td>
                <Td>
                  <span className="flex flex-col">
                    <span className="font-semibold text-ink">{kinds[r.kind as MessageKind] ?? r.kind}</span>
                    <span className="text-caption text-ink-3">{r.channel === "sms" ? "SMS" : "WhatsApp"}{r.location_name ? ` · ${r.location_name}` : ""}</span>
                  </span>
                </Td>
                <Td>
                  <span className="flex flex-col items-start gap-0.5">
                    <Badge tone={r.status === "sent" ? "ok" : r.status === "failed" || r.status === "dropped" ? "bad" : "neutral"}>{r.status}</Badge>
                    {r.error ? <span className="text-caption text-ink-3">{r.error}</span> : null}
                  </span>
                </Td>
                <Td mono>{r.attempts}</Td>
                <Td mono>{when(r.sent_at)}</Td>
              </tr>
            ))}
          </Table>
        </OptionalCard>
      ) : null}
    </SettingsPage>
  );
}
