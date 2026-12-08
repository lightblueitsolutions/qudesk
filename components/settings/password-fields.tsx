"use client";

import { useState } from "react";
import { Eye, EyeOff, WandSparkles } from "lucide-react";
import { Field } from "@/components/ui/field";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/validation/password";

// No look-alike characters (0/O, 1/l/I), so a password read out at the desk is typed right.
const LETTERS = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGITS = "23456789";

function pick(set: string, n: number): string[] {
  const out: string[] = [];
  const buf = new Uint32Array(n);
  crypto.getRandomValues(buf);
  for (const x of buf) out.push(set[x % set.length]!);
  return out;
}

/** 12 characters, at least 3 digits, shuffled. */
export function generatePassword(): string {
  const chars = [...pick(LETTERS, 9), ...pick(DIGITS, 3)];
  const order = new Uint32Array(chars.length);
  crypto.getRandomValues(order);
  return chars.map((c, i) => [order[i]!, c] as const).sort((a, b) => a[0] - b[0]).map(([, c]) => c).join("");
}

/**
 * Password box with show and generate, and the "change at first sign-in" tick (D-0135).
 * `optional` leaves the box empty-able: with no password the person signs in with a
 * one-time code instead.
 */
export function PasswordFields({ optional, error }: { optional?: boolean; error?: string }) {
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  const [force, setForce] = useState(true);
  return (
    <div className="flex flex-col gap-3">
      <Field
        label={optional ? "Password (optional)" : "New password"}
        help={`${PASSWORD_MIN} to ${PASSWORD_MAX} characters with at least one letter and one digit.${optional ? " Leave it empty to have them sign in with an emailed code instead." : ""}`}
        error={error}
      >
        <div className="flex gap-2">
          <input
            name="password" type={shown ? "text" : "password"} value={value} onChange={(e) => setValue(e.target.value)}
            autoComplete="new-password" spellCheck={false} autoCapitalize="none"
            required={!optional} minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX}
            pattern="(?=.*[A-Za-z])(?=.*[0-9]).*" title="At least one letter and one digit"
            className="qd-input figures min-w-0 flex-1"
          />
          <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => setShown((s) => !s)} aria-label={shown ? "Hide password" : "Show password"} aria-pressed={shown}>
            {shown ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
          </button>
          <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => { setValue(generatePassword()); setShown(true); }}>
            <WandSparkles size={16} aria-hidden />Generate
          </button>
        </div>
      </Field>
      <label className={`flex items-start gap-2 text-table ${optional && !value ? "text-ink-4" : ""}`}>
        <input type="checkbox" name="force_reset" className="qd-check mt-0.5" checked={force || (optional && !value)} disabled={optional && !value} onChange={(e) => setForce(e.target.checked)} />
        <span>
          Force password reset on first sign-in
          <span className="qd-help block">
            {force || (optional && !value) ? "They choose their own password the first time they sign in." : "They sign in straight away with this password. Share it with them privately."}
          </span>
        </span>
      </label>
    </div>
  );
}
