import type { ShellContext } from "@/lib/context/types";
import { firstOf } from "@/lib/format/shown";
import { createT, formatText, type T } from "@/lib/labels/format";
import { isNewKind, MESSAGE_KINDS, messageLanguages, PROVIDED_MESSAGES, type MessageKind } from "@/lib/messaging/templates";
import { problemText, STATUS_TEXT } from "@/lib/messaging/problems";
import { listConnections, listMessageTemplates, outboxLog } from "@/lib/messaging/data";
import { formatWhen } from "@/lib/time/clock";
import { storedSettings } from "@/lib/admin/data";
import { Badge, Table, Td } from "@/components/ui/panel";
import { SectionTabs, SettingsCard, SettingsPage } from "./layout";
import { kindLabels } from "./messaging-section";
import { TemplateForm } from "./messaging-forms";
import { setTemplateApprovalAction } from "@/lib/messaging/actions";
import type { TemplateRow } from "@/lib/messaging/data";

/**
 * Template Master (v6 §8.3, D-0156): the text of every automatic message, one per message and
 * {person} language, and a Delivery log tab with the last 100 sends. The log needs
 * messaging.manage, as before; names and numbers never show in it.
 */
export async function TemplatesSection({ ctx, tab }: { ctx: ShellContext; tab: string }) {
  const t = createT(ctx.labels);
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const canLog = can("messaging.manage");
  const active = tab === "log" && canLog ? "log" : "texts";
  const kinds = kindLabels(t);
  const tabs = [
    { id: "texts", label: "Message texts", href: "/settings/templates" },
    ...(canLog ? [{ id: "log", label: "Delivery log", href: "/settings/templates?tab=log" }] : []),
  ];

  return (
    <SettingsPage title="Template Master" description={t("The words of every automatic message to {person_plural}. Leave a text empty to use the provided one.")}
      scope="Every change is audited">
      {tabs.length > 1 ? <SectionTabs label="Template Master" tabs={tabs} active={active} /> : null}
      {active === "log" ? <DeliveryLog t={t} clock={ctx.clock} kinds={kinds} /> : <MessageTexts ctx={ctx} kinds={kinds} canEdit={can("templates.manage")} />}
    </SettingsPage>
  );
}

async function MessageTexts({ ctx, kinds, canEdit }: { ctx: ShellContext; kinds: Record<MessageKind, string>; canEdit: boolean }) {
  const t = createT(ctx.labels);
  const [templates, stored, connections] = await Promise.all([listMessageTemplates(), storedSettings(), listConnections()]);
  const whatsapp = connections.some((c) => c.channel === "whatsapp");
  const stored1 = (key: string) => stored.find((s) => s.key === key && s.level === "organisation" && (s.scope_id ?? null) === null);
  return (
    <SettingsCard title="Message texts" description={t("One per message and {person} language. Those for your team go in English.")} flush>
      {MESSAGE_KINDS.map((k) => (
        <div key={k} className="grid grid-cols-1 gap-3 border-b border-line px-4 py-4 last:border-0 desktop:grid-cols-[12rem_minmax(0,1fr)_minmax(0,1fr)]">
          <div className="flex flex-col items-start gap-1">
            <p className="text-table font-semibold">{kinds[k]}</p>
            {isNewKind(k, new Date()) ? <Badge tone="info">New</Badge> : null}
            <TemplateStatus ids={messageLanguages(k).map((lang) => templates.find((x) => x.kind === k && x.language === lang)?.provider_template_id ?? "")} />
          </div>
          {messageLanguages(k).map((lang) => {
            const row = templates.find((x) => x.kind === k && x.language === lang);
            const settingKey = lang === "en" ? (k === "booking_confirmation" ? "messages.booking_reference_template" : k === "token_issued" ? "messages.token_template" : null) : null;
            const fromSetting = settingKey ? stored1(settingKey)?.value : null;
            const body = settingKey ? (typeof fromSetting === "string" && fromSetting !== "provided" ? fromSetting : "") : row?.body ?? "";
            const provided = formatText((PROVIDED_MESSAGES[k][lang] ?? "").replace(/\{\{/g, "[").replace(/\}\}/g, "]"), ctx.labels);
            return (
              <div key={lang} className="flex min-w-0 flex-col gap-1">
                <span className="text-caption font-semibold text-ink-3">{lang === "en" ? "English" : "മലയാളം"}</span>
                <TemplateForm kind={k} language={lang} body={body} provided={provided} providedRaw={(PROVIDED_MESSAGES[k][lang] ?? "")}
                  labels={ctx.labels} templateId={row?.provider_template_id ?? ""} approvedIn={whatsapp ? row?.provider_language ?? "" : undefined} canEdit={canEdit} />
                {row ? <ApprovalLine row={row} canEdit={canEdit} /> : null}
              </div>
            );
          })}
        </div>
      ))}
    </SettingsCard>
  );
}

/**
 * Provider approval (v6.1 §11.4). SMS (DLT) and WhatsApp send only texts the provider has approved,
 * named here by their template ID. wa.me taps need none.
 */
function TemplateStatus({ ids }: { ids: string[] }) {
  const set = ids.filter(Boolean).length;
  if (set === ids.length) return <Badge tone="ok">Template IDs set</Badge>;
  if (set > 0) return <Badge tone="warn">{`Template ID set for ${set} of ${ids.length}`}</Badge>;
  return <Badge tone="neutral">No template ID yet</Badge>;
}

/**
 * Provider approval of the current text (v6.1 §11.4, D-0209). While a new text waits, or after the
 * provider turns it down, automatic messages keep going out with the last approved text and ID.
 */
function ApprovalLine({ row, canEdit }: { row: TemplateRow; canEdit: boolean }) {
  if (!row.provider_template_id && !row.approved_provider_template_id) return null;
  const last = row.approved_provider_template_id
    ? `Sending the last approved text (ID ${row.approved_provider_template_id}).`
    : "Nothing is sent by SMS or WhatsApp until a text is approved.";
  return (
    <div className="flex flex-wrap items-center gap-2 text-caption text-ink-3" data-testid={`approval-${row.kind}-${row.language}`}>
      {row.approval_status === "approved" ? <Badge tone="ok">Approved for SMS and WhatsApp</Badge>
        : row.approval_status === "pending" ? <Badge tone="warn">Waiting for approval</Badge>
        : <Badge tone="bad">Turned down</Badge>}
      {row.approval_status !== "approved" ? <span>{last}</span> : null}
      {canEdit && row.approval_status === "pending" ? (
        <span className="flex gap-1">
          {(["approved", "rejected"] as const).map((st) => (
            <form key={st} action={setTemplateApprovalAction}>
              <input type="hidden" name="kind" value={row.kind} />
              <input type="hidden" name="language" value={row.language} />
              <input type="hidden" name="status" value={st} />
              <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm">{st === "approved" ? "Mark approved" : "Mark turned down"}</button>
            </form>
          ))}
        </span>
      ) : null}
    </div>
  );
}

/** The nightly clean-up removes messages after 90 days. */
async function DeliveryLog({ t, clock, kinds }: { t: T; clock: ShellContext["clock"]; kinds: Record<MessageKind, string> }) {
  const { rows: log, more } = firstOf(await outboxLog(101), 100);
  return (
    <SettingsCard title="Delivery log" description={`${more ? "The last 100 automatic messages; older ones are not shown." : t("Every automatic message of the last 90 days at your {location_plural}.")} Numbers and names are never shown here.`}
      actions={<Badge tone="neutral">{more ? "Last 100" : String(log.length)}</Badge>} flush>
      <Table head={["Queued", "Message", "Status", "Tries", "Sent"]} empty={log.length ? undefined : "Nothing sent yet."}>
        {log.map((r) => (
          <tr key={r.id}>
            <Td mono>{formatWhen(r.created_at, clock)}</Td>
            <Td>
              <span className="flex flex-col">
                <span className="font-semibold text-ink">{kinds[r.kind as MessageKind] ?? r.kind}</span>
                <span className="text-caption text-ink-3">{r.channel === "sms" ? "SMS" : "WhatsApp"}{r.location_name ? ` · ${r.location_name}` : ""}</span>
              </span>
            </Td>
            <Td>
              <span className="flex flex-col items-start gap-0.5">
                <Badge tone={r.status === "sent" ? "ok" : r.status === "failed" || r.status === "dropped" ? "bad" : "neutral"}>{STATUS_TEXT[r.status] ?? r.status}</Badge>
                {r.error ? <span className="text-caption text-ink-3">{t(problemText(r.error))}</span> : null}
              </span>
            </Td>
            <Td mono>{r.attempts}</Td>
            <Td mono>{r.sent_at ? formatWhen(r.sent_at, clock) : "—"}</Td>
          </tr>
        ))}
      </Table>
    </SettingsCard>
  );
}
