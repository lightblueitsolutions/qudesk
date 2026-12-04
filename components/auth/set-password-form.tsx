"use client";

import { useActionState } from "react";
import { setPassword, type PasswordState } from "@/app/actions/auth";
import { Field, TextInput } from "@/components/ui/field";

export function SetPasswordForm() {
  const [state, action, pending] = useActionState(setPassword, {} as PasswordState);
  return (
    <form action={action} className="flex flex-col gap-4">
      <h1 className="font-display text-h1 text-ink">Set your password</h1>
      <Field label="New password" help="8 to 128 characters, with at least one letter and one digit." error={state.error}>
        <TextInput name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={128} autoFocus />
      </Field>
      <Field label="Type it again">
        <TextInput name="confirm" type="password" autoComplete="new-password" required minLength={8} maxLength={128} />
      </Field>
      <button type="submit" className="qd-btn qd-btn--primary qd-btn--lg w-full" disabled={pending}>Save and continue</button>
    </form>
  );
}
