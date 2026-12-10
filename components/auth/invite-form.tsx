"use client";

import { useActionState } from "react";
import { acceptInvite, type PasswordState } from "@/app/actions/auth";
import { Field, TextInput } from "@/components/ui/field";

export function InviteForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(acceptInvite, {} as PasswordState);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <Field label="Choose a password" help="8 to 72 characters, with at least one letter and one digit." error={state.error}>
        <TextInput name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={72} autoFocus />
      </Field>
      <Field label="Type it again">
        <TextInput name="confirm" type="password" autoComplete="new-password" required minLength={8} maxLength={72} />
      </Field>
      <button type="submit" className="qd-btn qd-btn--primary qd-btn--lg w-full" disabled={pending}>Save and sign in</button>
    </form>
  );
}
