"use client";

import { useActionState, useState } from "react";
import { resetSettingAction, saveSettingAction, type ActionState } from "@/lib/admin/actions";
import { Badge } from "@/components/ui/panel";
import type { SettingType } from "@/lib/settings/registry";
import { CONTROLS, REF_DATE_PARTS, flagsValue, multiSelected, multiValue, refExample, refFormat, type RefFormat } from "@/lib/settings/controls";

/**
 * One generated settings control (05 §4): typed input, save, and "Use the inherited value".
 * Never shows raw JSON or an enum key (D-0141): on/off is a switch, lists are a switch per
 * option, and option names arrive already worded through the label helper (`optionLabels`).
 */
export function SettingRow({ settingKey, title, type, level, scopeId, value, stored, source, canEdit, optionLabels = {} }: {
  settingKey: string; title: string; type: SettingType; level: "organisation" | "location"; scopeId: string | null;
  value: unknown; stored: boolean; source: string; canEdit: boolean; optionLabels?: Record<string, string>;
}) {
  const [state, save, saving] = useActionState(saveSettingAction, {} as ActionState);
  const [resetState, reset] = useActionState(resetSettingAction, {} as ActionState);
  const [cid, setCid] = useState(() => crypto.randomUUID());
  const [val, setVal] = useState<unknown>(() => initial(settingKey, type, value));
  const ctl = CONTROLS[settingKey];
  const label = (o: string) => optionLabels[o] ?? o;
  const common = { disabled: !canEdit };

  const switchRow = (key: string, text: string, on: boolean, onChange: (on: boolean) => void, disabled = false) => (
    <label key={key} className="flex items-center justify-between gap-3 py-1 text-table text-ink">
      <span>{text}</span>
      <input type="checkbox" role="switch" aria-label={text} checked={on} disabled={!canEdit || disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );

  const control = (() => {
    if (ctl?.kind === "multi") {
      const sel = val as string[];
      return (
        <div className="min-w-0 flex-1 divide-y divide-line rounded-control border border-line px-3 py-1" role="group" aria-label={title}>
          {ctl.options.map((o) => switchRow(o, label(o), sel.includes(o),
            (on) => setVal(on ? [...sel, o] : sel.filter((x) => x !== o)), sel.includes(o) && sel.length <= ctl.min))}
        </div>
      );
    }
    if (ctl?.kind === "flags") {
      const f = val as Record<string, boolean>;
      return (
        <div className="min-w-0 flex-1 divide-y divide-line rounded-control border border-line px-3 py-1" role="group" aria-label={title}>
          {ctl.options.map((o) => switchRow(o, label(o), !!f[o], (on) => setVal({ ...f, [o]: on })))}
        </div>
      );
    }
    if (ctl?.kind === "ref_format") {
      const f = val as RefFormat;
      return (
        <div className="grid min-w-0 flex-1 grid-cols-[5rem_minmax(0,1fr)_5rem] gap-2">
          <label className="grid gap-1 text-caption text-ink-3">Prefix
            <input {...common} className="qd-input uppercase" maxLength={6} value={f.prefix} onChange={(e) => setVal({ ...f, prefix: e.target.value.replace(/[^A-Za-z0-9]/g, "").toUpperCase() })} />
          </label>
          <label className="grid gap-1 text-caption text-ink-3">Date
            <select {...common} className="qd-select" value={f.date} onChange={(e) => setVal({ ...f, date: e.target.value as RefFormat["date"] })}>
              {REF_DATE_PARTS.map((d) => <option key={d} value={d}>{label(d)}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-caption text-ink-3">Number digits
            <select {...common} className="qd-select figures" value={f.sequenceDigits} onChange={(e) => setVal({ ...f, sequenceDigits: Number(e.target.value) })}>
              {[2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <p className="col-span-3 text-caption text-ink-3">Example: <span className="figures font-semibold text-ink">{refExample(f, new Date())}</span></p>
        </div>
      );
    }
    switch (type.kind) {
      case "boolean": {
        const on = val === true;
        return (
          <label className="flex h-10 items-center gap-3 text-table text-ink">
            <input type="checkbox" role="switch" aria-label={title} checked={on} disabled={!canEdit} onChange={(e) => setVal(e.target.checked)} />
            <span>{on ? "On" : "Off"}</span>
          </label>
        );
      }
      case "integer":
        return <input {...common} aria-label={title} type="number" min={type.min} max={type.max} className="qd-input figures w-32" value={String(val ?? "")} onChange={(e) => setVal(e.target.value)} />;
      case "enum":
        return (
          <select {...common} aria-label={title} className="qd-select min-w-0 flex-1" value={String(val ?? "")} onChange={(e) => setVal(e.target.value)}>
            {type.options.map((o) => <option key={o} value={o}>{label(o)}</option>)}
          </select>
        );
      case "text":
        return <input {...common} aria-label={title} className="qd-input min-w-0 flex-1" maxLength={type.maxLength} value={String(val ?? "")} onChange={(e) => setVal(e.target.value)} />;
      default:
        // Only reached by a JSON setting with no control in lib/settings/controls.ts; a unit test keeps that from shipping.
        return <textarea {...common} aria-label={title} className="qd-input h-20 min-w-0 flex-1 py-2 font-mono text-caption" value={String(val ?? "")} onChange={(e) => setVal(e.target.value)} />;
    }
  })();

  return (
    <div className="grid grid-cols-1 items-start gap-x-6 gap-y-2 border-b border-line px-4 py-3 last:border-0 tablet:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]" title={settingKey}>
      <div className="min-w-0">
        <p className="text-table font-semibold text-ink">{title}</p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <Badge tone={stored ? "info" : "neutral"}>{source}</Badge>
          {stored && canEdit ? (
            <form action={reset}>
              <input type="hidden" name="cid" value={cid} />
              <input type="hidden" name="key" value={settingKey} />
              <input type="hidden" name="level" value={level} />
              {scopeId ? <input type="hidden" name="scope_id" value={scopeId} /> : null}
              <button type="submit" className="text-caption font-semibold text-brand-text hover:underline">Use inherited</button>
            </form>
          ) : null}
        </div>
      </div>
      <form action={(f) => { save(f); setCid(crypto.randomUUID()); }} className="flex min-w-0 items-start gap-2">
        <input type="hidden" name="cid" value={cid} />
        <input type="hidden" name="key" value={settingKey} />
        <input type="hidden" name="level" value={level} />
        {scopeId ? <input type="hidden" name="scope_id" value={scopeId} /> : null}
        <input type="hidden" name="value" value={toJson(settingKey, type, val)} />
        {control}
        {canEdit ? <button type="submit" className="qd-btn qd-btn--secondary" disabled={saving}>Save</button> : null}
      </form>
      {state.error || resetState.error ? <p className="text-small text-bad tablet:col-span-2">{state.error ?? resetState.error}</p> : null}
      {state.ok && !state.error ? <p className="text-small text-ok tablet:col-span-2">Saved.</p> : null}
    </div>
  );
}

function initial(key: string, type: SettingType, v: unknown): unknown {
  const ctl = CONTROLS[key];
  if (ctl?.kind === "multi") return multiSelected(ctl, v);
  if (ctl?.kind === "flags") return flagsValue(ctl, v);
  if (ctl?.kind === "ref_format") return refFormat(v);
  if (type.kind === "boolean") return v === true;
  if (v === null || v === undefined) return "";
  if (type.kind === "json") return JSON.stringify(v, null, 2);
  return String(v);
}

function toJson(key: string, type: SettingType, v: unknown): string {
  const ctl = CONTROLS[key];
  if (ctl?.kind === "multi") return JSON.stringify(multiValue(ctl, v as string[]));
  if (ctl) return JSON.stringify(v);
  switch (type.kind) {
    case "boolean": return v === true ? "true" : "false";
    case "integer": return v === "" ? "null" : String(Number(v));
    case "json": return String(v).trim() === "" ? "null" : String(v);
    default: return JSON.stringify(String(v ?? ""));
  }
}
