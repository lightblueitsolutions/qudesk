"use client";

import { useActionState, useState } from "react";
import { closeRequestAction, correctNameAction, openRequestAction, removeRequestAction } from "@/lib/privacy/actions";
import type { ActionState } from "@/lib/admin/actions";
import { createT, type Labels } from "@/lib/labels/format";
import { Modal } from "@/components/ui/modal";
import { PhoneInput } from "@/components/ui/phone-input";

type FindBy = "mobile" | "token" | "reference";

export function OpenRequestForm({ countryCode, labels, locations, locationId }: {
  countryCode: string; labels: Labels; locations: { id: string; name: string }[]; locationId: string | null;
}) {
  const t = createT(labels);
  const [state, act, pending] = useActionState(openRequestAction, {} as ActionState);
  const [cid, setCid] = useState(() => crypto.randomUUID());
  const [by, setBy] = useState<FindBy>("mobile");
  const field = "flex flex-col gap-1 text-caption text-ink-3";
  return (
    <form action={(f) => { act(f); setCid(crypto.randomUUID()); }} className="flex flex-wrap items-end gap-3" key={state.at}>
      <input type="hidden" name="cid" value={cid} />
      <label className={field}>Search by
        <select name="by" className="qd-select w-44" value={by} onChange={(e) => setBy(e.target.value as FindBy)}>
          <option value="mobile">Mobile</option>
          <option value="token">{t("{Token} and day")}</option>
          <option value="reference">{t("{Booking} reference")}</option>
        </select>
      </label>
      {by === "mobile" ? <label className={field}>Mobile<PhoneInput defaultCode={countryCode} /></label> : null}
      {by === "token" ? (
        <>
          <label className={field}>{t("{Token}")}<input name="token" required maxLength={7} placeholder="14 or P-3" className="qd-input figures w-28" autoComplete="off" /></label>
          <label className={field}>Day<input name="date" type="date" required className="qd-input figures w-40" /></label>
          <label className={field}>{t("{Location}")}
            <select name="location_id" required className="qd-select w-44" defaultValue={locationId ?? locations[0]?.id}>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
        </>
      ) : null}
      {by === "reference" ? <label className={field}>{t("{Booking} reference")}<input name="reference" required maxLength={40} className="qd-input figures w-44" autoComplete="off" /></label> : null}
      <label className={field}>Request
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

function CloseRequest({ id, text }: { id: string; text: string }) {
  const [state, close, closing] = useActionState(closeRequestAction, {} as ActionState);
  const [cid] = useState(() => crypto.randomUUID());
  return (
    <form action={close} className="inline-flex items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="cid" value={cid} />
      <button type="submit" disabled={closing} className="qd-btn qd-btn--secondary qd-btn--sm">{text}</button>
      {state.error ? <span role="alert" className="text-caption text-bad">{state.error}</span> : null}
    </form>
  );
}

/** A visitor without a mobile has no card in the register, so the name is put right here. */
function CorrectName({ id, personId }: { id: string; personId: string }) {
  const [state, save, saving] = useActionState(correctNameAction, {} as ActionState);
  const [[cid, cid2]] = useState(() => [crypto.randomUUID(), crypto.randomUUID()]);
  return (
    <form action={save} className="inline-flex items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="person_id" value={personId} />
      <input type="hidden" name="cid" value={cid} />
      <input type="hidden" name="cid2" value={cid2} />
      <input name="name" required maxLength={80} aria-label="Right name" placeholder="Right name" className="qd-input w-44" autoComplete="off" />
      <button type="submit" disabled={saving} className="qd-btn qd-btn--secondary qd-btn--sm">Save and mark corrected</button>
      {state.error ? <span role="alert" className="text-caption text-bad">{state.error}</span> : null}
    </form>
  );
}

export function RequestActions({ id, kind, personId, labels }: { id: string; kind: "access" | "correction" | "removal"; personId: string | null; labels: Labels }) {
  const t = createT(labels);
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cid] = useState(() => crypto.randomUUID());
  if (kind === "access") {
    return (
      <span className="inline-flex items-center gap-2">
        <form method="post" action={`/api/privacy/access/${id}`}><button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm">Download</button></form>
        <CloseRequest id={id} text="Mark as given" />
      </span>
    );
  }
  if (kind === "correction") return personId ? <CorrectName id={id} personId={personId} /> : <CloseRequest id={id} text="Mark corrected" />;
  return (
    <>
      <button type="button" className="qd-btn qd-btn--danger qd-btn--sm" onClick={() => setConfirm(true)}>Remove identity</button>
      {error ? <span role="alert" className="ml-2 text-caption text-bad">{error}</span> : null}
      <Modal open={confirm} onClose={() => setConfirm(false)} size="sm" title={personId ? t("Remove this {person}'s name?") : "Remove this mobile and its names?"}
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
