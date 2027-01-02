"use client";

import { useActionState, useState } from "react";
import { setPassword, type PasswordState } from "@/lib/auth/actions";
import { NewPasswordPair } from "@/components/auth/new-password-pair";
import { Field, TextInput } from "@/components/ui/field";

export function SetPasswordForm({ askCurrent }: { askCurrent: boolean }) {
  const [state, action, pending] = useActionState(setPassword, {} as PasswordState);
  const [shown, setShown] = useState(false);
  return (
    <form action={action} className="flex flex-col gap-4">
      <h1>{askCurrent ? "Change your password" : "Set your password"}</h1>
      {askCurrent ? (
        <Field label="Current password" help="Forgot it? Sign out, choose “Forgot password?” on the sign-in page, and come back here." error={state.currentError}>
          <div className="qd-join">
            <TextInput name="current" type={shown ? "text" : "password"} autoComplete="current-password" required maxLength={128}
              autoFocus spellCheck={false} autoCapitalize="none" />
            <button type="button" className="qd-btn" onClick={() => setShown((s) => !s)}
              aria-label={shown ? "Hide current password" : "Show current password"} aria-pressed={shown}>
              {shown ? "Hide" : "Show"}
            </button>
          </div>
        </Field>
      ) : null}
      <NewPasswordPair label="New password" error={state.error} autoFocus={!askCurrent} />
      <button type="submit" className="qd-btn qd-btn--primary qd-btn--lg w-full" disabled={pending}>Save and continue</button>
    </form>
  );
}
