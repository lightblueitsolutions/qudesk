"use client";

import { useState } from "react";
import { Field, TextInput } from "@/components/ui/field";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/validation/password-limits";

/**
 * A new password typed twice, with one eye button that shows or hides both (v6.1 §5.2: every
 * password field has show-password, hidden by default). Used by Set your password and the
 * invite link page.
 */
export function NewPasswordPair({ label, error, autoFocus = true }: { label: string; error?: string; autoFocus?: boolean }) {
  const [shown, setShown] = useState(false);
  const type = shown ? "text" : "password";
  return (
    <>
      <Field label={label} help={`${PASSWORD_MIN} to ${PASSWORD_MAX} characters, with at least one letter and one digit.`} error={error}>
        <div className="qd-join">
          <TextInput name="password" type={type} autoComplete="new-password" required minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX}
            autoFocus={autoFocus} spellCheck={false} autoCapitalize="none" />
          <button type="button" className="qd-btn" onClick={() => setShown((s) => !s)}
            aria-label={shown ? "Hide password" : "Show password"} aria-pressed={shown}>
            {shown ? "Hide" : "Show"}
          </button>
        </div>
      </Field>
      <Field label="Type it again">
        <TextInput name="confirm" type={type} autoComplete="new-password" required minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX}
          spellCheck={false} autoCapitalize="none" />
      </Field>
    </>
  );
}
