"use client";

import { Mail } from "lucide-react";
import { useActionState, useState, useTransition } from "react";
import { acceptHandoverAction, cancelHandoverAction, sendHandoverCodeAction, type HandoverState } from "@/lib/auth/handover-actions";
import { FormStatus } from "@/components/ui/form-status";

export function AcceptHandover({ id, text }: { id: string; text: string }) {
  const [sent, setSent] = useState<HandoverState>({});
  const [sending, startSend] = useTransition();
  const [state, action, pending] = useActionState(acceptHandoverAction, {} as HandoverState);
  const [declineState, decline, declining] = useActionState(cancelHandoverAction, {} as HandoverState);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-table text-ink-2">{text}</p>
      <form action={action} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="id" value={id} />
        <button type="button" className="qd-btn qd-btn--primary" disabled={sending} onClick={() => startSend(async () => setSent(await sendHandoverCodeAction()))}>
          <Mail size={16} aria-hidden />{sent.codeSentTo ? "Send another code" : "Email me a code"}
        </button>
        {sent.codeSentTo ? (
          <>
            <label className="qd-field"><span className="qd-label">Code sent to {sent.codeSentTo}</span>
              <input name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required autoComplete="one-time-code" className="qd-input figures w-32" />
            </label>
            <button type="submit" className="qd-btn qd-btn--primary" disabled={pending}>Accept</button>
          </>
        ) : null}
      </form>
      <form action={decline}>
        <input type="hidden" name="id" value={id} />
        <button type="submit" className="qd-btn qd-btn--secondary" disabled={declining}>Decline</button>
      </form>
      <FormStatus state={state.error ? state : declineState.error ? declineState : sent} />
    </div>
  );
}
