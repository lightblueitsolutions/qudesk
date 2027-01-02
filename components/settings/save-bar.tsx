"use client";

import { useCallback, useEffect, useId, useRef, useState, type RefObject } from "react";
import { setUnsaved } from "@/lib/ui/unsaved";
import { Check } from "lucide-react";
import type { ActionState } from "@/lib/admin/actions";
import { LINE_LOST } from "@/lib/arrival/attempts";

/** The form's values as one string; idempotency ids (cid*), what was there before (was*) and files are left out. */
function snapshot(form: HTMLFormElement | null): string {
  if (!form) return "";
  const out: [string, string][] = [];
  for (const [k, v] of new FormData(form).entries()) if (!k.startsWith("cid") && !k.startsWith("was") && typeof v === "string") out.push([k, v]);
  return JSON.stringify(out);
}

/**
 * Tracks whether a settings form differs from what was last saved (D-0130). The snapshot is
 * taken on mount and again after every successful save, so Save is only live while there is
 * something to save and the bar says so at once. After a refused save the form is as unsaved as before.
 */
export function useDirty(ref: RefObject<HTMLFormElement | null>, { ok, at }: ActionState) {
  const [dirty, setDirty] = useState(false);
  const saved = useRef("");
  const check = useCallback(() => setDirty(snapshot(ref.current) !== saved.current), [ref]);
  const id = useId();
  // The update pill asks before reloading while this form has unsaved changes (v6.1 §9.6).
  useEffect(() => {
    setUnsaved(id, dirty);
    return () => setUnsaved(id, false);
  }, [id, dirty]);
  // A new save (or the first render) resets the form to clean, during render, not in an effect.
  const [savedAt, setSavedAt] = useState(ok ? at : undefined);
  if (ok && savedAt !== at) {
    setSavedAt(at);
    setDirty(false);
  }

  useEffect(() => {
    saved.current = snapshot(ref.current);
  }, [ref, savedAt]);

  useEffect(() => {
    const f = ref.current;
    if (!f) return;
    f.addEventListener("input", check);
    f.addEventListener("change", check);
    return () => { f.removeEventListener("input", check); f.removeEventListener("change", check); };
  }, [ref, check]);

  const discard = useCallback(() => {
    const f = ref.current;
    if (!f) return;
    f.reset();
    // Let controlled previews (examples, the receipt preview) follow the reset values.
    requestAnimationFrame(() => f.dispatchEvent(new Event("change", { bubbles: true })));
  }, [ref]);

  return { dirty, discard, check };
}

/**
 * The bar at the bottom of a settings form: what state the form is in, Discard and Save.
 * It sticks to the bottom of the screen so Save is always in reach on a long form. After a lost line Save stays live even
 * when the form is put back as it was, because nobody knows whether that save arrived.
 */
export function SaveBar({ dirty, pending, state, onDiscard, saveLabel = "Save changes", form, saved = "Saved. Every screen shows the change now." }: {
  dirty: boolean; pending: boolean; state: ActionState; onDiscard: () => void; saveLabel?: string; /** The form it saves, where the bar stands outside it. */ form?: string; saved?: string;
}) {
  // Discard puts an answer aside together with what was typed.
  const [aside, setAside] = useState<ActionState | null>(null);
  const error = aside === state ? undefined : state.error;
  const lost = !!error?.startsWith(LINE_LOST);
  const unsaved = dirty && !pending && !error;
  const status = pending ? "Saving…"
    : error ? <span className="text-bad" role="alert">{error}</span>
    : dirty ? <><i aria-hidden />Unsaved changes</>
    : state.ok ? <span className="inline-flex items-center gap-1.5 text-ok" role="status"><Check size={14} aria-hidden />{saved}</span>
    : "No changes";
  return (
    <div className={`qd-savebar ${unsaved ? "is-dirty" : ""}`}>
      <p className="qd-savebar__state" aria-live="polite">{status}</p>
      <button type="button" className="qd-btn qd-btn--secondary" onClick={() => { setAside(state); onDiscard(); }} disabled={(!dirty && !error) || pending}>Discard</button>
      <button type="submit" form={form} className="qd-btn qd-btn--primary" disabled={(!dirty && !lost) || pending}>{pending ? "Saving…" : saveLabel}</button>
    </div>
  );
}
