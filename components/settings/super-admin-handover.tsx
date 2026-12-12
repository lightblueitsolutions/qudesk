"use client";

import { useActionState, useState, useTransition } from "react";
import { ShieldCheck } from "lucide-react";
import { sendHandoverCodeAction, startHandoverAction, type HandoverState } from "@/lib/auth/handover-actions";
import { FormStatus } from "@/components/ui/form-status";

/**
 * Make Super Admin (v4.1 §5.6, D-0149): grant, or hand over and move yourself to a role. You
 * confirm with a fresh emailed code; they then accept with their own code on their next visit.
 */
export function SuperAdminHandover({ userId, name, roles }: { userId: string; name: string; roles: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"grant" | "transfer">("grant");
  const [sent, setSent] = useState<HandoverState>({});
  const [sending, startSend] = useTransition();
  const [state, action, pending] = useActionState(startHandoverAction, {} as HandoverState);
  const send = () => startSend(async () => setSent(await sendHandoverCodeAction()));
  return (
    <section className="rounded-panel border border-line" data-testid="super-admin-handover">
      <h3 className="flex items-center gap-2 border-b border-line px-4 py-3 text-h3 font-semibold"><ShieldCheck size={16} aria-hidden className="text-ink-3" />Super Admin</h3>
      <div className="flex items-center gap-4 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-table font-semibold text-ink">Make Super Admin</p>
          <p className="text-caption text-ink-3">Give {name} full control, or hand yours over. You confirm with an emailed code; they accept with theirs.</p>
        </div>
        {!open ? <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => setOpen(true)}>Start</button> : null}
      </div>
      {open && state.ok ? (
        <p className="border-t border-line bg-ok-bg/40 px-4 py-3 text-small text-ink-2" role="status">
          Offer sent. {name} accepts it with their own code the next time they open QuDesk. It lasts 24 hours.
        </p>
      ) : open ? (
        <form action={action} className="flex flex-col gap-3 border-t border-line bg-sunken px-4 py-4">
          <input type="hidden" name="to_user" value={userId} />
          <div role="radiogroup" aria-label="Kind" className="flex flex-col gap-2">
            <label className="flex items-start gap-2 text-table">
              <input type="radio" name="mode" value="grant" checked={mode === "grant"} onChange={() => setMode("grant")} className="mt-1" />
              <span>Add as another Super Admin <span className="qd-help block">You both stay Super Admins.</span></span>
            </label>
            <label className="flex items-start gap-2 text-table">
              <input type="radio" name="mode" value="transfer" checked={mode === "transfer"} onChange={() => setMode("transfer")} className="mt-1" />
              <span>Hand over to them <span className="qd-help block">When they accept, you move to the role you pick here.</span></span>
            </label>
          </div>
          {mode === "transfer" ? (
            <label className="qd-field"><span className="qd-label">My role afterwards</span>
              <select name="from_role" required className="qd-select" defaultValue="">
                <option value="" disabled>Choose a role</option>
                {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </label>
          ) : null}
          <div className="flex flex-wrap items-end gap-2">
            <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={send} disabled={sending}>
              {sent.codeSentTo ? "Send another code" : "Email me a code"}
            </button>
            {sent.codeSentTo ? (
              <label className="qd-field"><span className="qd-label">Code sent to {sent.codeSentTo}</span>
                <input name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required autoComplete="one-time-code" className="qd-input figures w-32" />
              </label>
            ) : null}
            {sent.codeSentTo ? <button type="submit" className="qd-btn qd-btn--primary qd-btn--sm" disabled={pending}>Confirm</button> : null}
            <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => setOpen(false)}>Cancel</button>
          </div>
          <FormStatus state={state.error ? state : sent} />
        </form>
      ) : null}
    </section>
  );
}
