"use client";

import { PhoneInput } from "@/components/ui/phone-input";
import { useActionState, useState } from "react";
import type { Labels } from "@/lib/labels/format";
import { ALLOWED_FIELDS, ENGLISH_LANGUAGES, fillTemplate, SAMPLE_VALUES, smsLength, unknownFields, type MessageKind } from "@/lib/messaging/templates";
import type { ActionState } from "@/lib/admin/actions";
import {
  deleteConnectionAction, saveChannelsAction, saveNoticeChannelsAction, saveChecklistAction, saveConnectionAction, saveTemplateAction,
} from "@/lib/messaging/actions";

function Note({ state, okText }: { state: ActionState; okText: string }) {
  if (state.error) return <p role="alert" className="text-table text-bad">{state.error}</p>;
  if (state.ok) return <p role="status" className="text-table text-ok">{okText}</p>;
  return null;
}

function useCid() {
  const [cid, setCid] = useState(() => crypto.randomUUID());
  return [cid, () => setCid(crypto.randomUUID())] as const;
}

/** Paste keys, a number to test with, and Save and test. */
export function ConnectionForm({ channel, providers, sender, connected, countryCode }: {
  countryCode: string;
  channel: "sms" | "whatsapp"; providers: { id: string; label: string; fields: { key: string; label: string; secret: boolean; optional?: boolean }[] }[];
  sender: boolean; connected: boolean;
}) {
  const [state, save, saving] = useActionState(saveConnectionAction, {} as ActionState);
  const [delState, remove, removing] = useActionState(deleteConnectionAction, {} as ActionState);
  const [cid, nextCid] = useCid();
  const [provider, setProvider] = useState(providers[0]!.id);
  const fields = providers.find((p) => p.id === provider)?.fields ?? [];
  return (
    <div className="flex flex-col gap-3">
      <form action={(f) => { save(f); nextCid(); }} className="grid grid-cols-1 gap-3 desktop:grid-cols-2">
        <input type="hidden" name="cid" value={cid} />
        <input type="hidden" name="channel" value={channel} />
        {providers.length > 1 ? (
          <label className="flex flex-col gap-1 text-table">
            <span className="font-semibold">Account type</span>
            <select name="provider" className="qd-select" value={provider} onChange={(e) => setProvider(e.target.value)}>
              {providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
        ) : <input type="hidden" name="provider" value={provider} />}
        {fields.map((fl) => (
          <label key={fl.key} className="flex flex-col gap-1 text-table">
            <span className="font-semibold">{fl.label}{fl.optional ? <span className="font-normal text-ink-3"> (optional)</span> : null}</span>
            <input name={fl.key} type={fl.secret ? "password" : "text"} autoComplete="off" className="qd-input font-mono" required={!fl.optional} maxLength={1000} />
          </label>
        ))}
        {sender ? (
          <label className="flex flex-col gap-1 text-table">
            <span className="font-semibold">Sender ID (DLT header)</span>
            <input name="sender_id" className="qd-input font-mono" maxLength={40} />
          </label>
        ) : null}
        <label className="flex flex-col gap-1 text-table">
          <span className="font-semibold">Send a test to</span>
          <PhoneInput name="test_to" ccName="test_to_cc" defaultCode={countryCode} required />
          <span className="text-caption text-ink-3">Your own mobile.</span>
        </label>
        <label className="flex flex-col gap-1 text-table">
          <span className="font-semibold">{channel === "sms" ? "Test flow ID" : "Test template name"}</span>
          <input name="test_template" className="qd-input font-mono" maxLength={120} placeholder={channel === "whatsapp" ? "hello_world" : ""} />
        </label>
        {channel === "whatsapp" ? (
          <label className="flex flex-col gap-1 text-table">
            <span className="font-semibold">Language of the test template</span>
            <LanguageSelect name="test_language" />
            <span className="text-caption text-ink-3">Not needed for hello_world.</span>
          </label>
        ) : null}
        <div className="flex items-center gap-3 desktop:col-span-2">
          <button type="submit" className="qd-btn qd-btn--primary" disabled={saving}>{saving ? "Testing…" : "Save and test"}</button>
          <Note state={state} okText="Connected. The test message was accepted." />
        </div>
      </form>
      {connected ? (
        <form action={(f) => { remove(f); nextCid(); }} className="flex items-center gap-3">
          <input type="hidden" name="cid" value={cid} />
          <input type="hidden" name="channel" value={channel} />
          <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={removing}>Remove connection</button>
          <Note state={delState} okText="Removed. Messages waiting on it were dropped." />
        </form>
      ) : null}
    </div>
  );
}

/** Meta refuses a template in any other language than the approved one, so "English" alone is not enough. */
function LanguageSelect({ name, value, ...rest }: { name: string; value?: string } & Pick<React.ComponentProps<"select">, "disabled" | "className" | "aria-label">) {
  return (
    <select name={name} defaultValue={value || "en"} {...rest} className={`qd-select ${rest.className ?? ""}`}>
      {ENGLISH_LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
    </select>
  );
}

/** DLT or Meta steps the organisation ticks off as they finish them. */
export function ChecklistForm({ channel, items, checked }: { channel: string; items: { id: string; label: string }[]; checked: Record<string, boolean> }) {
  const [state, save, saving] = useActionState(saveChecklistAction, {} as ActionState);
  const [cid, nextCid] = useCid();
  return (
    <form action={(f) => { save(f); nextCid(); }} className="flex flex-col gap-2">
      <input type="hidden" name="cid" value={cid} />
      <input type="hidden" name="channel" value={channel} />
      {items.map((i) => (
        <label key={i.id} className="flex items-center gap-2 text-table">
          <input type="checkbox" name="item" value={i.id} defaultChecked={!!checked[i.id]} className="qd-check" />
          {i.label}
        </label>
      ))}
      <div className="flex items-center gap-3">
        <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={saving}>Save checklist</button>
        <Note state={state} okText="Saved." />
      </div>
    </form>
  );
}

/** #57: the channel for each automatic message; a channel shows only once connected. */
export function ChannelsForm({ kinds, value, active, canEdit }: {
  kinds: { id: string; label: string; isNew?: boolean; off?: string }[]; value: Record<string, string>; active: { sms: boolean; whatsapp: boolean }; canEdit: boolean;
}) {
  const [state, save, saving] = useActionState(saveChannelsAction, {} as ActionState);
  const [cid, nextCid] = useCid();
  return (
    <form action={(f) => { save(f); nextCid(); }} className="flex flex-col">
      <input type="hidden" name="cid" value={cid} />
      {kinds.map((k) => (
        <div key={k.id} className="grid grid-cols-[minmax(0,1fr)_12rem] items-center gap-3 border-b border-line px-4 py-2">
          <span className="flex items-center gap-2 text-table">
            {k.label}
            {k.isNew ? <span className="inline-flex h-5 items-center rounded-full bg-brand-subtle px-2 text-caption font-semibold text-brand-text">New</span> : null}
          </span>
          <select name={k.id} defaultValue={value[k.id] ?? "off"} className="qd-select" disabled={!canEdit} aria-label={k.label}>
            <option value="off">{k.off ?? "Off (wa.me tap only)"}</option>
            {active.sms || value[k.id] === "sms" ? <option value="sms">SMS</option> : null}
            {active.whatsapp || value[k.id] === "whatsapp" ? <option value="whatsapp">WhatsApp</option> : null}
          </select>
        </div>
      ))}
      <div className="flex items-center gap-3 px-4 py-3">
        {canEdit ? <button type="submit" className="qd-btn qd-btn--primary qd-btn--sm" disabled={saving}>Save channels</button> : null}
        <Note state={state} okText="Saved." />
      </div>
    </form>
  );
}

/** Ways a notice to the team can also go. Only ways that work are offered. */
export function NoticesForm({ ways, on, canEdit }: { ways: { id: string; label: string; hint: string }[]; on: Record<string, unknown>; canEdit: boolean }) {
  const [state, save, saving] = useActionState(saveNoticeChannelsAction, {} as ActionState);
  const [cid, nextCid] = useCid();
  return (
    <form action={(f) => { save(f); nextCid(); }} className="flex flex-col gap-2">
      <input type="hidden" name="cid" value={cid} />
      {ways.map((w) => (
        <label key={w.id} className="flex items-start gap-2 text-table">
          <input type="checkbox" name="way" value={w.id} defaultChecked={on[w.id] === true} disabled={!canEdit} className="qd-check mt-0.5" />
          <span className="flex flex-col"><span>{w.label}</span><span className="text-caption text-ink-3">{w.hint}</span></span>
        </label>
      ))}
      {canEdit && ways.length ? (
        <div className="flex items-center gap-3"><button type="submit" className="qd-btn qd-btn--primary qd-btn--sm" disabled={saving}>Save</button><Note state={state} okText="Saved." /></div>
      ) : null}
    </form>
  );
}

/**
 * One message text and its provider template ID, per language (v6.1 §11.4): the fields it may
 * use, a live preview with made-up values, its SMS length and parts, and a reset to the provided text.
 */
export function TemplateForm({ kind, language, body, provided, providedRaw, labels, templateId, approvedIn, canEdit }: {
  kind: MessageKind; language: string; body: string; provided: string; providedRaw: string; labels: Labels; templateId: string;
  /** The language the WhatsApp template was approved in. Undefined: no WhatsApp account, nothing to choose. */
  approvedIn?: string; canEdit: boolean;
}) {
  const [state, save, saving] = useActionState(saveTemplateAction, {} as ActionState);
  const [cid, nextCid] = useCid();
  const [text, setText] = useState(body);
  const source = text.trim() ? text : providedRaw;
  const unknown = unknownFields(kind, text);
  const preview = fillTemplate(source, labels, SAMPLE_VALUES);
  const size = smsLength(preview);
  const id = `tpl-${kind}-${language}`;
  return (
    <form action={(f) => { save(f); nextCid(); }} className="flex flex-col gap-2">
      <input type="hidden" name="cid" value={cid} />
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="language" value={language} />
      <textarea name="body" value={text} onChange={(e) => setText(e.target.value)} placeholder={provided} maxLength={1000} disabled={!canEdit} lang={language}
        className="qd-input h-20 py-2 text-table" aria-label={`Text (${language})`} aria-describedby={`${id}-fields ${id}-size`}
        aria-invalid={unknown.length ? true : undefined} />
      <p id={`${id}-fields`} className="text-caption text-ink-3">
        Fields: {ALLOWED_FIELDS[kind].map((f) => <code key={f} className="mr-1 rounded-sm bg-sunken px-1 font-mono">{`{{${f}}}`}</code>)}
      </p>
      {unknown.length ? (
        <p role="alert" className="text-caption text-bad">{`Not a field of this message: ${unknown.map((f) => `{{${f}}}`).join(", ")}`}</p>
      ) : null}
      <div className="rounded-control border border-line bg-sunken px-3 py-2" data-testid="template-preview">
        <p className="text-caption font-semibold text-ink-3">Preview, with made-up values</p>
        <p className="whitespace-pre-wrap text-table text-ink" lang={language}>{preview}</p>
        <p id={`${id}-size`} className="mt-1 text-caption text-ink-3" data-testid="template-size">
          {`${size.chars} characters · ${size.segments} SMS${size.segments === 1 ? "" : " parts"}${size.unicode ? " (Unicode: 70 per SMS)" : ""}`}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input name="provider_template_id" defaultValue={templateId} maxLength={120} disabled={!canEdit} placeholder="Template ID"
          className="qd-input w-56 font-mono" aria-label="Template ID" />
        {approvedIn !== undefined && language === "en" ? <LanguageSelect name="provider_language" value={approvedIn} disabled={!canEdit} className="w-40" aria-label="Approved language on WhatsApp" /> : null}
        {canEdit ? <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={saving || unknown.length > 0}>Save</button> : null}
        {canEdit && body ? (
          <button type="submit" name="reset" value="1" className="qd-btn qd-btn--ghost qd-btn--sm" disabled={saving}
            onClick={() => setText("")}>Reset to provided text</button>
        ) : null}
        <Note state={state} okText="Saved." />
      </div>
    </form>
  );
}
