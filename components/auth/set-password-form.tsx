"use client";

import { useActionState } from "react";
import { setPassword, type PasswordState } from "@/lib/auth/actions";
import { NewPasswordPair } from "@/components/auth/new-password-pair";

export function SetPasswordForm() {
  const [state, action, pending] = useActionState(setPassword, {} as PasswordState);
  return (
    <form action={action} className="flex flex-col gap-4">
      <h1 className="font-display text-h1 text-ink">Set your password</h1>
      <NewPasswordPair label="New password" error={state.error} />
      <button type="submit" className="qd-btn qd-btn--primary qd-btn--lg w-full" disabled={pending}>Save and continue</button>
    </form>
  );
}
