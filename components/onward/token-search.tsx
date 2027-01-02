"use client";

import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { firstOf } from "@/lib/format/shown";
import { findVisitsAction, type FoundVisit } from "@/lib/onward/actions";

/**
 * The 64 px token search of the touchpoint and pipeline entry screens (ux-spec 10.5, 10.6):
 * always focused, numeric keyboard on touch, exact match on the number ("12", "D-4", "P-2").
 * Typing a name or mobile digits lists today's matches so same-name visitors show apart.
 */
export function useTokenSearch(locationId: string) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<FoundVisit[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    const n = ++seq.current;
    const s = q.trim();
    const h = setTimeout(async () => {
      const r = s ? await findVisitsAction(locationId, s) : { ok: true as const, data: [] as FoundVisit[] };
      if (n === seq.current) setFound(r.ok ? r.data : []);
    }, s ? 120 : 0);
    return () => clearTimeout(h);
  }, [q, locationId]);
  const norm = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const exact = found.filter((f) => norm(f.token) === norm(q) || (/^\d+$/.test(q.trim()) && f.token_series === "main" && String(f.token_number) === q.trim()));
  const match = found.find((f) => f.visit_id === chosen) ?? (exact.length === 1 ? exact[0] : found.length === 1 ? found[0] : undefined) ?? null;
  const reset = () => { setQ(""); setFound([]); setChosen(null); };
  return { q, setQ: (v: string) => { setQ(v); setChosen(null); }, found, match, choose: setChosen, reset };
}

export function TokenSearchField({ value, onChange, placeholder, inputRef }: {
  value: string; onChange: (v: string) => void; placeholder: string; inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <label className="relative block w-full">
      <Search size={24} className="absolute top-1/2 left-4 -translate-y-1/2 text-ink-3" aria-hidden />
      <input ref={inputRef} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder}
        className="qd-input qd-token-search w-full" inputMode="search" autoComplete="off" autoFocus data-testid="token-search" />
    </label>
  );
}

export function Matches({ found, chosen, onChoose }: { found: FoundVisit[]; chosen: string | null; onChoose: (id: string) => void }) {
  if (found.length < 2) return null;
  const { rows, more } = firstOf(found, 20);
  return (
    <div className="flex flex-col gap-2">
    <div className="flex flex-wrap gap-2" role="listbox" aria-label="Matches">
      {rows.map((f) => (
        <button key={f.visit_id} type="button" role="option" aria-selected={chosen === f.visit_id} className="qd-opt" onClick={() => onChoose(f.visit_id)}>
          <span className="figures font-semibold">{f.token}</span> {f.person_name ?? ""} <span className="qd-opt__sub figures">{f.phone ?? ""}</span>
        </button>
      ))}
    </div>
    {more ? <p className="text-caption text-ink-3" role="status">Showing the latest 20. Type more of the name, or the number, to find the others.</p> : null}
    </div>
  );
}
