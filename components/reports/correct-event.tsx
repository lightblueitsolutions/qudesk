"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { correctAction } from "@/lib/arrival/actions";
import { LINE_LOST } from "@/lib/arrival/attempts";
import { Field, TextInput } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";

/** Takes an action back after its 60 seconds of Undo are over, with a reason (03 §18). The database decides who may and whether it still can. */
export function CorrectEvent({ id, what }: { id: string; what: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [cid, setCid] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = () => { setCid(crypto.randomUUID()); setError(null); setBusy(false); setOpen(true); };
  async function send(f: FormData) {
    setBusy(true);
    const r = await correctAction(cid, id, String(f.get("reason") ?? "")).catch(() => ({ ok: false as const, error: LINE_LOST }));
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setOpen(false);
    router.refresh();
  }
  return (
    <>
      <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={start} aria-label={`Correct: ${what}`}>Correct</button>
      <Modal open={open} onClose={() => setOpen(false)} title="Take this action back" size="sm"
        footer={<>
          <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setOpen(false)}>Cancel</button>
          <button type="submit" form={`correct-${id}`} className="qd-btn qd-btn--primary" disabled={busy}>Take it back</button>
        </>}>
        <form id={`correct-${id}`} className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void send(new FormData(e.currentTarget)); }}>
          <p className="text-table text-ink-2">{what}. Everything goes back to how it was just before. The log keeps both, with your name and the reason.</p>
          <Field label="Reason"><TextInput name="reason" required minLength={5} maxLength={200} autoFocus /></Field>
          {error ? <p className="qd-msg qd-msg--danger" role="alert">{error}</p> : null}
        </form>
      </Modal>
    </>
  );
}
