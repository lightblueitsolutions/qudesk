"use client";

import { useActionState, useState, useTransition } from "react";
import { confirmMobileAction, sendMobileCodeAction, type CodeMobileState } from "@/lib/auth/code-mobile-actions";
import { Badge } from "@/components/ui/panel";
import { phoneText } from "@/lib/print/phone-text";

export interface CodeMobile { available: boolean; phone: string | null; confirmed: boolean }

/** Confirm the mobile on the account before a sign-in code can go to it (standard §5.4: a verified number). */
export function CodeMobileCard({ s }: { s: CodeMobile }) {
  const [sent, setSent] = useState<CodeMobileState>({});
  const [sending, start] = useTransition();
  const [state, confirm, checking] = useActionState(confirmMobileAction, {} as CodeMobileState);
  const error = state.error ?? sent.error;
  if (!s.phone) return <p className="text-table text-ink-2">Add your mobile number under My profile first. Then you confirm it here.</p>;
  return (
    <div className="flex flex-col gap-3 text-table" data-testid="code-mobile">
      <p className="flex flex-wrap items-center gap-2">
        <span className="figures">{phoneText(s.phone)}</span>
        {s.confirmed ? <Badge tone="ok">Confirmed</Badge> : <Badge tone="warn">Not confirmed</Badge>}
      </p>
      <p className="text-ink-2">
        {s.confirmed
          ? "On the sign-in page, choose Sign in another way, then Send an OTP to your mobile. Your second step stays as it is: such a code never replaces it."
          : "Confirm that this number is yours. Then you can sign in with a code that comes to it."}
      </p>
      {!s.confirmed ? (
        <form action={confirm} className="flex flex-wrap items-end gap-2">
          <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={sending} onClick={() => start(async () => setSent(await sendMobileCodeAction()))}>
            {sent.sent ? "Send another code" : "Send me a code"}
          </button>
          {sent.sent ? (
            <>
              <label className="qd-field"><span className="qd-label">6-digit code</span>
                <input name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required autoComplete="one-time-code" className="qd-input figures w-32" />
              </label>
              <button type="submit" className="qd-btn qd-btn--primary qd-btn--sm" disabled={checking}>Confirm</button>
              <p className="w-full text-caption text-ink-3">If the code comes by email instead, your mobile could not be reached and the number cannot be confirmed now.</p>
            </>
          ) : null}
        </form>
      ) : null}
      {error ? <p role="alert" className="text-bad">{error}</p> : null}
    </div>
  );
}
