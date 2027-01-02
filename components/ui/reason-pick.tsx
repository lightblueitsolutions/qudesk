"use client";

import { useEffect, useState } from "react";
import { reasonsAction } from "@/lib/reasons/actions";
import { NOTE_LENGTH, type Picked, type Reason, type ReasonType } from "@/lib/reasons/types";
import { SkeletonText } from "./skeleton";

/** Asked once in five minutes per place and kind. */
const asked = new Map<string, Promise<Reason[]>>();
const FRESH = 5 * 60_000;
const ask = (type: ReasonType, location: string) => {
  const key = `${type}:${location}`;
  let p = asked.get(key);
  if (!p) { p = reasonsAction(type, location); asked.set(key, p); setTimeout(() => asked.delete(key), FRESH); p.then((r) => { if (!r.length) asked.delete(key); }, () => asked.delete(key)); }
  return p;
};

/** The reasons of one kind here: null while they come, an empty list when they can't be read (then words will do). */
export function useReasons(type: ReasonType, location: string, wanted: boolean, given?: readonly Reason[]): readonly Reason[] | null {
  const [list, setList] = useState<{ location: string; rows: readonly Reason[] } | null>(null);
  useEffect(() => {
    if (!wanted || given) return;
    let live = true;
    ask(type, location).then((rows) => { if (live) setList({ location, rows }); }, () => { if (live) setList({ location, rows: [] }); });
    return () => { live = false; };
  }, [type, location, wanted, given]);
  return given ?? (list?.location === location ? list.rows : null);
}

/**
 * The one way a reason is asked (v8.1 §8.13, D-0462): pick from the list; words are only the note of the reason picked.
 * The note opens by itself where the reason needs one, and behind "Add a note" for the others.
 */
export function ReasonPick({ reasons, value, onChange, label = "Reason", testId = "reason-pick" }: {
  reasons: readonly Reason[] | null; value: Picked; onChange: (p: Picked) => void; label?: string; testId?: string;
}) {
  const [more, setMore] = useState(false);
  const chosen = reasons?.find((r) => r.id === value.id);
  const note = reasons && (!reasons.length || chosen?.needs_note || (chosen && (more || value.note)));
  if (reasons === null) return <SkeletonText lines={2} />;
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-2" data-testid={testId}>
      {reasons.length ? (
        <div className="flex flex-wrap gap-1.5">
          {reasons.map((r) => (
            <button key={r.id} type="button" className="qd-opt" aria-pressed={r.id === value.id} onClick={() => { setMore(false); onChange({ id: r.id, note: "" }); }}>{r.name}</button>
          ))}
        </div>
      ) : null}
      {note ? (
        <input value={value.note} onChange={(e) => onChange({ id: value.id, note: e.target.value })} maxLength={NOTE_LENGTH} className="qd-input" autoFocus={!!chosen}
          aria-label={reasons.length ? "Note" : label} placeholder={reasons.length ? "Note" : label} aria-required={!reasons.length || chosen?.needs_note} />
      ) : chosen ? <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm self-start" onClick={() => setMore(true)}>Add a note</button> : null}
    </div>
  );
}
