"use client";

import { useActionState } from "react";
import { acceptInvite, type PasswordState } from "@/app/actions/auth";
import { NewPasswordPair } from "@/components/auth/new-password-pair";

export function InviteForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(acceptInvite, {} as PasswordState);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <NewPasswordPair label="Choose a password" error={state.error} />
      <button type="submit" className="qd-btn qd-btn--primary qd-btn--lg w-full" disabled={pending}>Save and sign in</button>
    </form>
  );
}
