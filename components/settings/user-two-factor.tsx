"use client";

import { useActionState, useState } from "react";
import { ShieldCheck } from "lucide-react";
import type { ActionState } from "@/lib/admin/actions";
import { resetUserTwoFactorAction } from "@/lib/auth/two-factor-actions";
import { FormStatus } from "@/components/ui/form-status";

/**
 * A user's two-factor switch and lock, inside the Add / Edit user form (v6.1 §5.7, D-0197).
 * The role wins: Mandatory shows both as set and fixed; Off says it is not used.
 */
export function UserTwoFactorFields({ mode, on, locked, disabled }: { mode: "off" | "optional" | "mandatory" | undefined; on: boolean; locked: boolean; disabled: boolean }) {
  const [isOn, setOn] = useState(on);
  const fixed = mode === "mandatory";
  return (
    <section className="flex flex-col gap-2 rounded-panel border border-line p-4" data-testid="user-two-factor">
      <h3 className="flex items-center gap-2 text-h3 font-semibold"><ShieldCheck size={16} aria-hidden className="text-ink-3" />Two-factor sign-in</h3>
      {disabled ? null : <input type="hidden" name="two_factor_present" value="1" />}
      {fixed ? <p className="text-caption text-ink-3">Their role makes it mandatory, so it is on and they cannot turn it off.</p>
        : mode === "off" || !mode ? <p className="text-caption text-ink-3">Their role does not use two-factor, so this waits until the role allows it.</p>
        : <p className="text-caption text-ink-3">Their role leaves it to each person.</p>}
      <label className="flex items-center gap-2 text-table">
        <input type="checkbox" name="two_factor_on" checked={fixed || isOn} onChange={(e) => setOn(e.target.checked)} disabled={disabled || fixed} className="qd-check" />
        Two-factor on for them
      </label>
      <label className="flex items-center gap-2 text-table">
        <input type="checkbox" name="two_factor_locked" defaultChecked={fixed || locked} disabled={disabled || fixed || !isOn} className="qd-check" />
        Locked in: they cannot turn it off
      </label>
      {fixed && !disabled ? <><input type="hidden" name="two_factor_on" value="on" /><input type="hidden" name="two_factor_locked" value={locked ? "on" : ""} /></> : null}
    </section>
  );
}

/** Reset two-factor for someone who lost access: the right users.reset_2fa, never for oneself (D-0287). */
export function ResetTwoFactor({ userId }: { userId: string }) {
  const [cid] = useState(() => crypto.randomUUID());
  const [state, action, pending] = useActionState(resetUserTwoFactorAction, {} as ActionState);
  return (
    <form action={action} className="flex flex-col items-start gap-2">
      <input type="hidden" name="cid" value={cid} />
      <input type="hidden" name="user_id" value={userId} />
      <label className="flex items-start gap-2 text-table">
        <input type="checkbox" name="identity_checked" required className="qd-check mt-0.5" />
        I checked who they are, in person or on a phone number I know
      </label>
      <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={pending}>Reset two-factor</button>
      <FormStatus state={state} savedText="Reset. They are signed out everywhere and set it up again at their next sign-in." />
    </form>
  );
}
