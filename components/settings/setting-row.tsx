"use client";

import { useActionState, useState } from "react";
import { resetSettingAction, saveSettingAction, type ActionState } from "@/app/actions/admin";
import { Badge } from "@/components/ui/panel";
import type { SettingType } from "@/lib/settings/registry";

/** One generated settings control (05 §4): typed input, save, and "Use the inherited value". */
export function SettingRow({ settingKey, title, type, level, scopeId, value, stored, source, canEdit }: {
  settingKey: string; title: string; type: SettingType; level: "organisation" | "location"; scopeId: string | null;
  value: unknown; stored: boolean; source: string; canEdit: boolean;
}) {
  const [state, save, saving] = useActionState(saveSettingAction, {} as ActionState);
  const [resetState, reset] = useActionState(resetSettingAction, {} as ActionState);
  const [cid, setCid] = useState(() => crypto.randomUUID());
  const [raw, setRaw] = useState(() => toInput(type, value));

  const control = (() => {
    const common = { disabled: !canEdit, "aria-label": title };
    switch (type.kind) {
      case "boolean":
        return (
          <select {...common} className="qd-select w-32" value={raw} onChange={(e) => setRaw(e.target.value)}>
            <option value="true">On</option>
            <option value="false">Off</option>
          </select>
        );
      case "integer":
        return <input {...common} type="number" min={type.min} max={type.max} className="qd-input figures w-32" value={raw} onChange={(e) => setRaw(e.target.value)} />;
      case "enum":
        return (
          <select {...common} className="qd-select w-48" value={raw} onChange={(e) => setRaw(e.target.value)}>
            {type.options.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        );
      case "text":
        return <input {...common} className="qd-input" maxLength={type.maxLength} value={raw} onChange={(e) => setRaw(e.target.value)} />;
      default:
        return <textarea {...common} className="qd-input h-20 py-2 font-mono text-caption" value={raw} onChange={(e) => setRaw(e.target.value)} />;
    }
  })();

  return (
    <div className="grid grid-cols-1 gap-2 border-b border-line px-4 py-3 desktop:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <p className="text-table font-semibold text-ink">{title}</p>
        <p className="font-mono text-caption text-ink-4">{settingKey}</p>
      </div>
      <form action={(f) => { save(f); setCid(crypto.randomUUID()); }} className="flex items-start gap-2">
        <input type="hidden" name="cid" value={cid} />
        <input type="hidden" name="key" value={settingKey} />
        <input type="hidden" name="level" value={level} />
        {scopeId ? <input type="hidden" name="scope_id" value={scopeId} /> : null}
        <input type="hidden" name="value" value={toJson(type, raw)} />
        {control}
        {canEdit ? <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={saving}>Save</button> : null}
      </form>
      <div className="flex items-center gap-2">
        <Badge tone={stored ? "info" : "neutral"}>{source}</Badge>
        {stored && canEdit ? (
          <form action={reset}>
            <input type="hidden" name="cid" value={cid} />
            <input type="hidden" name="key" value={settingKey} />
            <input type="hidden" name="level" value={level} />
            {scopeId ? <input type="hidden" name="scope_id" value={scopeId} /> : null}
            <button type="submit" className="qd-btn qd-btn--ghost qd-btn--sm">Use inherited</button>
          </form>
        ) : null}
      </div>
      {state.error || resetState.error ? <p className="text-small text-bad desktop:col-span-3">{state.error ?? resetState.error}</p> : null}
      {state.ok && !state.error ? <p className="text-small text-ok desktop:col-span-3">Saved.</p> : null}
    </div>
  );
}

function toInput(type: SettingType, v: unknown): string {
  if (v === null || v === undefined) return type.kind === "boolean" ? "false" : "";
  if (type.kind === "json") return JSON.stringify(v, null, 2);
  return String(v);
}

function toJson(type: SettingType, raw: string): string {
  switch (type.kind) {
    case "boolean": return raw === "true" ? "true" : "false";
    case "integer": return raw === "" ? "null" : String(Number(raw));
    case "json": return raw.trim() === "" ? "null" : raw;
    default: return JSON.stringify(raw);
  }
}
