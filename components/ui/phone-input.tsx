"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import { countries, splitE164 } from "@/lib/regions/countries";

/**
 * The country code in front of every phone field (LBIT v4.1 §12.4; D-0145): a locked, greyed
 * prefix set from the active {location}'s country (else the organisation's), with a small
 * explicit "Change country" control that opens a searchable list for a number from another
 * country. Choosing one locks the prefix again.
 */
export function CountryPrefix({ dial, onDial, disabled, testId }: { dial: string; onDial: (d: string) => void; disabled?: boolean; testId?: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();
  const all = useMemo(() => countries(), []);
  const needle = q.trim().toLowerCase().replace(/^\+/, "");
  const rows = needle ? all.filter((c) => c.name.toLowerCase().includes(needle) || c.dial.slice(1).startsWith(needle) || c.code.toLowerCase() === needle) : all;

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  return (
    <div ref={box} className="relative flex shrink-0">
      <span className="qd-mobile__cc figures" aria-label="Country code" data-testid={testId}>{dial}</span>
      {!disabled ? (
        <button
          type="button" className="qd-mobile__change" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
          title="Change country" aria-label="Change country" onClick={() => { setOpen((o) => !o); setQ(""); }}
        >
          <ChevronDown size={14} aria-hidden />
        </button>
      ) : null}
      {open ? (
        <div className="absolute left-0 top-full z-[var(--z-pop,50)] mt-1 flex w-72 flex-col rounded-panel border border-line bg-surface shadow-lg">
          <label className="flex items-center gap-2 border-b border-line px-3 py-2">
            <Search size={14} aria-hidden className="text-ink-3" />
            <input
              autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a country or code"
              aria-label="Search a country or code" className="h-7 min-w-0 flex-1 bg-transparent text-table outline-none"
              onKeyDown={(e) => { if (e.key === "Enter" && rows[0]) { e.preventDefault(); onDial(rows[0].dial); setOpen(false); } }}
            />
          </label>
          <ul id={listId} role="listbox" aria-label="Countries" className="max-h-64 overflow-y-auto py-1">
            {rows.map((c) => (
              <li key={c.code} role="option" aria-selected={c.dial === dial}>
                <button type="button" className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-table hover:bg-hover"
                  onClick={() => { onDial(c.dial); setOpen(false); }}>
                  <span className="truncate">{c.name}</span><span className="figures text-ink-3">{c.dial}</span>
                </button>
              </li>
            ))}
            {!rows.length ? <li className="px-3 py-2 text-small text-ink-3">No country matches.</li> : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The shared phone field for forms (v4.1 §12.4): posts `phone_cc` (the dialling code) and
 * `phone` (the national number); the server joins and checks them as E.164. Editing a saved
 * number shows the code saved with it.
 */
export function PhoneInput({ defaultValue, defaultCode, required, disabled, name = "phone", ccName = "phone_cc", label = "Number" }: {
  defaultValue?: string | null; defaultCode: string; required?: boolean; disabled?: boolean; name?: string; ccName?: string; label?: string;
}) {
  const split = splitE164(defaultValue);
  const first = split?.dial ?? defaultCode;
  const [dial, setDial] = useState(first);
  const code = useRef<HTMLInputElement>(null);
  const told = useRef(dial);
  // A chosen country is a change of the form like any other, and a form that is put back puts the country back too.
  useEffect(() => {
    if (told.current === dial) return;
    told.current = dial;
    code.current?.dispatchEvent(new Event("change", { bubbles: true }));
  }, [dial]);
  useEffect(() => {
    const form = code.current?.form;
    const back = () => setDial(first);
    form?.addEventListener("reset", back);
    return () => form?.removeEventListener("reset", back);
  }, [first]);
  return (
    <span className="qd-mobile">
      <input ref={code} type="hidden" name={ccName} value={dial} />
      <CountryPrefix dial={dial} onDial={setDial} disabled={disabled} />
      <input
        name={name} defaultValue={split?.national ?? ""} className="qd-mobile__num figures" inputMode="tel" autoComplete="tel-national"
        aria-label={label} maxLength={16} pattern="[0-9 \-]{4,16}" required={required} disabled={disabled}
      />
    </span>
  );
}

/** The same field, controlled, for screens that hold the number in state. */
export function PhoneBox({ dial, onDial, value, onValue, disabled, autoFocus, testId, label = "Number" }: {
  dial: string; onDial: (d: string) => void; value: string; onValue: (v: string) => void; disabled?: boolean; autoFocus?: boolean; testId?: string; label?: string;
}) {
  return (
    <span className="qd-mobile">
      <CountryPrefix dial={dial} onDial={onDial} disabled={disabled} testId={testId ? `${testId}-cc` : undefined} />
      <input
        value={value} onChange={(e) => onValue(e.target.value)} className="qd-mobile__num figures" inputMode="tel" autoComplete="off"
        aria-label={label} maxLength={16} disabled={disabled} autoFocus={autoFocus} data-testid={testId}
      />
    </span>
  );
}
