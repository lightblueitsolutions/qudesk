"use client";

import { useActionState, useState } from "react";
import { closeRequestAction, openRequestAction, removeRequestAction } from "@/lib/privacy/actions";
import type { ActionState } from "@/lib/admin/actions";
import { Modal } from "@/components/ui/modal";
import { PhoneInput } from "@/components/ui/phone-input";

export function OpenRequestForm({ countryCode }: { countryCode: string }) {
  const [state, act, pending] = useActionState(openRequestAction, {} as ActionState);
  const [cid, setCid] = useState(() => crypto.randomUUID());
  return (
    <form action={(f) => { act(f); setCid(crypto.randomUUID()); }} className="flex flex-wrap items-end gap-3" key={state.at}>
      <input type="hidden" name="cid" value={cid} />
      <label className="flex flex-col gap-1 text-caption text-ink-3">Mobile<PhoneInput defaultCode={countryCode} /></label>
      <label className="flex flex-col gap-1 text-caption text-ink-3">Request
        <select name="kind" className="qd-select w-44" defaultValue="access">
          <option value="access">Access</option>
          <option value="correction">Correction</option>
          <option value="removal">Removal</option>
        </select>
      </label>
      <button type="submit" disabled={pending} className="qd-btn qd-btn--primary">Log request</button>
      {state.error ? <p role="alert" className="w-full text-caption text-bad">{state.error}</p> : null}
      {state.ok ? <p role="status" className="w-full text-caption text-ok">Request logged.</p> : null}
    </form>
  );
}

export function RequestActions({ id, kind }: { id: string; kind: "access" | "correction" | "removal" }) {
  const [closeState, close, closing] = useActionState(closeRequestAction, {} as ActionState);
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cid] = useState(() => crypto.randomUUID());
  if (kind === "access") return <a className="qd-btn qd-btn--secondary qd-btn--sm" href={`/api/privacy/access/${id}`} download>Download file</a>;
  if (kind === "correction") {
    return (
      <form action={close} className="inline-flex items-center gap-2">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="cid" value={cid} />
        <button type="submit" disabled={closing} className="qd-btn qd-btn--secondary qd-btn--sm">Mark corrected</button>
        {closeState.error ? <span className="text-caption text-bad">{closeState.error}</span> : null}
      </form>
    );
  }
  return (
    <>
      <button type="button" className="qd-btn qd-btn--danger qd-btn--sm" onClick={() => setConfirm(true)}>Remove identity</button>
      {error ? <span role="alert" className="ml-2 text-caption text-bad">{error}</span> : null}
      <Modal open={confirm} onClose={() => setConfirm(false)} size="sm" title="Remove this mobile and its names?"
        footer={
          <>
            <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setConfirm(false)}>Cancel</button>
            <button type="button" className="qd-btn qd-btn--danger" disabled={typed !== "REMOVE" || busy}
              onClick={async () => {
                setBusy(true);
                const r = await removeRequestAction(id, cid);
                setBusy(false);
                setConfirm(false);
                setError(r.ok ? null : r.error ?? null);
              }}>
              Remove for good
            </button>
          </>
        }>
        <p className="text-table text-ink-2">This cannot be undone. The locked safety copies still hold it until they expire, after 12 months at the latest. Type REMOVE to confirm.</p>
        <input className="qd-input mt-3" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Type REMOVE to confirm" autoComplete="off" />
      </Modal>
    </>
  );
}
