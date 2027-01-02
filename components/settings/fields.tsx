import type { ReactNode } from "react";

/** Server-rendered form pieces for setup sheets. */

export function CheckList({ name, options, checked, empty, fixed = [], fixedNote }: {
  name: string; options: { id: string; label: string }[]; checked: string[]; empty?: ReactNode;
  /** Shown but not to be changed here, with the reason. */
  fixed?: string[]; fixedNote?: string;
}) {
  return (
    <div className="flex max-h-60 flex-col gap-1.5 overflow-y-auto">
      <input type="hidden" name={`${name}__present`} value="1" />
      {options.length === 0 ? <span className="text-table text-ink-3">{empty}</span> : null}
      {options.map((o) => (
        <label key={o.id} className="flex items-center gap-2 text-table">
          <input type="checkbox" name={name} value={o.id} defaultChecked={checked.includes(o.id)} disabled={fixed.includes(o.id)} className="qd-check" />
          {/* A disabled box is not sent, which would take them off. */}
          {fixed.includes(o.id) && checked.includes(o.id) ? <input type="hidden" name={name} value={o.id} /> : null}
          <span className={fixed.includes(o.id) ? "text-ink-3" : undefined}>{o.label}</span>
        </label>
      ))}
      {fixedNote && options.some((o) => fixed.includes(o.id)) ? <span className="qd-help">{fixedNote}</span> : null}
    </div>
  );
}

export function Select({ name, options, value, blank }: { name: string; options: { id: string; label: string }[]; value?: string | null; blank?: string }) {
  return (
    <select name={name} defaultValue={value ?? ""} className="qd-select">
      {blank !== undefined ? <option value="">{blank}</option> : null}
      {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
    </select>
  );
}

export function Toggle({ name, checked, label }: { name: string; checked: boolean; label: string }) {
  return (
    <label className="flex items-center gap-2 text-table">
      <input type="hidden" name={name} value="false" />
      <input type="checkbox" name={name} value="true" defaultChecked={checked} className="qd-check" />
      {label}
    </label>
  );
}

/** A switch of a record's own settings: it sends what it showed too, so only a change is written (lib/setup/record-settings). */
export function SettingToggle({ name, on, label }: { name: string; on: boolean; label: string }) {
  return <><input type="hidden" name={`was:${name}`} value={String(on)} /><Toggle name={name} checked={on} label={label} /></>;
}

/** Hard or soft for a cap, beside its number. */
export function CapField({ prefix, cap, block, label }: { prefix: string; cap: number | string | null | undefined; block: string | undefined; label: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="qd-label">{label}</span>
      <div className="flex gap-2">
        <input name={`${prefix}_cap`} defaultValue={cap ?? ""} inputMode="numeric" pattern="[0-9]{0,3}" placeholder="No limit" className="qd-input figures w-28" aria-label={label} />
        <select name={`${prefix}_block`} defaultValue={block ?? "soft"} className="qd-select w-28" aria-label={`${label}: block`}>
          <option value="soft">Soft</option>
          <option value="hard">Hard</option>
        </select>
      </div>
    </div>
  );
}
