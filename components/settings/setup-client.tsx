"use client";

import { useActionState, useState } from "react";
import type { ActionState } from "@/app/actions/admin";
import {
  copyLastWeekAction, pairDisplayAction, setClosedDateAction, unpairDisplayAction, uploadShiftsAction,
  type CopyState, type UploadState,
} from "@/app/actions/setup";
import { FormStatus } from "@/components/ui/form-status";
import { SideSheet } from "@/components/ui/side-sheet";

/** Pair a waiting TV by its 6-digit code, or unpair it (revokes its secret at once). */
export function PairDisplay({ id, paired, name }: { id: string; paired: boolean; name: string }) {
  const [open, setOpen] = useState(false);
  const [cid, setCid] = useState("");
  const [state, action, pending] = useActionState(async (s: ActionState, f: FormData) => {
    const r = await (paired ? unpairDisplayAction : pairDisplayAction)(s, f);
    if (r.ok) setOpen(false);
    return r;
  }, {} as ActionState);
  return (
    <>
      <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => { setCid(crypto.randomUUID()); setOpen(true); }}>{paired ? "Unpair" : "Pair"}</button>
      <SideSheet open={open} onClose={() => setOpen(false)} title={`${paired ? "Unpair" : "Pair"} ${name}`}>
        <form action={action} className="flex flex-col gap-4">
          <input type="hidden" name="cid" value={cid} />
          <input type="hidden" name="id" value={id} />
          {paired ? (
            <p className="text-body text-ink-2">The TV stops at once and shows a new pairing code. Pair it again to bring it back.</p>
          ) : (
            <label className="qd-field">
              <span className="qd-label">Code on the TV</span>
              <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required autoFocus className="qd-input figures w-40 text-h2 tracking-widest" />
              <span className="qd-help">Valid for 15 minutes after it appears.</span>
            </label>
          )}
          <div className="flex items-center gap-3">
            <button type="submit" className={`qd-btn ${paired ? "qd-btn--danger" : "qd-btn--primary"}`} disabled={pending}>{paired ? "Unpair" : "Pair"}</button>
            <FormStatus state={state} />
          </div>
        </form>
      </SideSheet>
    </>
  );
}

/** A booking link path with a Copy button that copies the full address. */
export function CopyLink({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="inline-flex items-center gap-2">
      <span>{path}</span>
      <button
        type="button"
        className="qd-btn qd-btn--ghost qd-btn--sm"
        onClick={async () => {
          await navigator.clipboard.writeText(`${window.location.origin}${path}`);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </span>
  );
}

/** Copy last week onto the week shown. Reports how many were copied and skipped. */
export function CopyLastWeek({ locationId, week, labels }: { locationId: string; week: string; labels: { button: string; done: (c: number, s: number) => string } }) {
  const [cid, setCid] = useState(() => crypto.randomUUID());
  const [state, action, pending] = useActionState(async (s: CopyState, f: FormData) => {
    const r = await copyLastWeekAction(s, f);
    setCid(crypto.randomUUID());
    return r;
  }, {} as CopyState);
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="cid" value={cid} />
      <input type="hidden" name="location_id" value={locationId} />
      <input type="hidden" name="week" value={week} />
      <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={pending}>{labels.button}</button>
      {state.ok ? <span className="text-small text-ok" role="status">{labels.done(state.copied ?? 0, state.skipped ?? 0)}</span> : <FormStatus state={state} />}
    </form>
  );
}

/** Upload sheet (ux-spec §10.15): drop area, then Row · Column · Problem; nothing saved while any row fails. */
export function UploadShifts({ locationId, messages, columns }: { locationId: string; messages: Record<string, string>; columns: string }) {
  const [open, setOpen] = useState(false);
  const [cid, setCid] = useState("");
  const [state, action, pending] = useActionState(async (s: UploadState, f: FormData) => {
    const r = await uploadShiftsAction(s, f);
    setCid(crypto.randomUUID());
    return r;
  }, {} as UploadState);
  return (
    <>
      <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => { setCid(crypto.randomUUID()); setOpen(true); }}>Upload sheet</button>
      <SideSheet open={open} onClose={() => setOpen(false)} title="Upload the weekly sheet">
        <form action={action} className="flex flex-col gap-4">
          <input type="hidden" name="cid" value={cid} />
          <input type="hidden" name="location_id" value={locationId} />
          <label className="flex h-30 cursor-pointer flex-col items-center justify-center gap-2 rounded-panel border border-dashed border-line-strong text-table text-ink-2">
            <span>Drop the weekly sheet here or choose a file</span>
            <input type="file" name="file" accept=".xlsx,.csv" required className="text-caption" />
          </label>
          <p className="text-caption text-ink-3">Columns: <span className="figures">{columns}</span>. Block columns take hard or soft. Every row is checked first; if any is wrong, nothing is saved.</p>
          <div className="flex items-center gap-3">
            <button type="submit" className="qd-btn qd-btn--primary" disabled={pending}>Check and save</button>
            {state.ok ? <span className="text-small text-ok" role="status">Saved {state.saved} rows.</span> : <FormStatus state={state} />}
          </div>
          {state.problems?.length ? (
            <table className="w-full border-collapse text-table">
              <thead><tr className="border-b border-line text-left text-caption text-ink-3"><th className="h-9 px-2">Row</th><th className="px-2">Column</th><th className="px-2">Problem</th></tr></thead>
              <tbody>
                {state.problems.map((p, i) => (
                  <tr key={i} className="border-b border-line">
                    <td className="figures h-10 px-2">{p.row}</td>
                    <td className="figures px-2">{p.column ?? "—"}</td>
                    <td className="px-2">{messages[p.problem] ?? p.problem}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </form>
      </SideSheet>
    </>
  );
}

/** Add or reopen one closed date. */
export function ClosedDateForm({ locationId, date, closed, label }: { locationId: string; date?: string; closed: boolean; label: string }) {
  const [cid, setCid] = useState(() => crypto.randomUUID());
  const [state, action, pending] = useActionState(async (s: ActionState, f: FormData) => {
    const r = await setClosedDateAction(s, f);
    setCid(crypto.randomUUID());
    return r;
  }, {} as ActionState);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="cid" value={cid} />
      <input type="hidden" name="location_id" value={locationId} />
      <input type="hidden" name="closed" value={closed ? "true" : "false"} />
      {date ? <input type="hidden" name="date" value={date} /> : <input type="date" name="date" required className="qd-input figures w-44" aria-label="Date" />}
      {closed && !date ? <input name="reason" maxLength={120} placeholder="Reason (optional)" className="qd-input w-56" aria-label="Reason" /> : null}
      <button type="submit" className={`qd-btn qd-btn--sm ${closed ? "qd-btn--secondary" : "qd-btn--ghost"}`} disabled={pending}>{label}</button>
      <FormStatus state={state} />
    </form>
  );
}
