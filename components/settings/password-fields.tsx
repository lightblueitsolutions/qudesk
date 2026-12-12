"use client";

import { useState } from "react";
import { Eye, EyeOff, WandSparkles } from "lucide-react";
import { Field } from "@/components/ui/field";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/validation/password-limits";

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
 * Password box with show and generate, a confirm box (v4.1 §5.2) and the "Must change password
 * at first sign-in" tick (D-0135, D-0149). `optional` leaves the box empty-able.
 */
export function PasswordFields({ optional, error, lockForce = false }: { optional?: boolean; error?: string; lockForce?: boolean }) {
  const [value, setValue] = useState("");
  const [confirm, setConfirm] = useState("");
  const [shown, setShown] = useState(false);
  const [force, setForce] = useState(true);
  const mismatch = !!value && !!confirm && value !== confirm;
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
          <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => { const g = generatePassword(); setValue(g); setConfirm(g); setShown(true); }}>
            <WandSparkles size={16} aria-hidden />Generate
          </button>
        </div>
      </Field>
      <Field label="Confirm password" error={mismatch ? "The two passwords do not match." : undefined}>
        <input
          name="password_confirm" type={shown ? "text" : "password"} value={confirm} onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password" spellCheck={false} autoCapitalize="none" required={!optional || !!value} maxLength={PASSWORD_MAX}
          pattern={value ? value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : undefined} title="Type the same password again"
          className="qd-input figures"
        />
      </Field>
      <label className={`flex items-start gap-2 text-table ${optional && !value ? "text-ink-4" : ""}`}>
        <input type="checkbox" name="force_reset" className="qd-check mt-0.5" checked={lockForce || force || (optional && !value)} disabled={lockForce || (optional && !value)} onChange={(e) => setForce(e.target.checked)} />
        {/* A disabled box is not submitted: send the locked value (v6.1 §5.2). */}
        {lockForce ? <input type="hidden" name="force_reset" value="on" /> : null}
        <span>
          Must change password at first sign-in
          <span className="qd-help block">
            {lockForce ? "Your role keeps this on: they choose their own password the first time they sign in." : force || (optional && !value) ? "They choose their own password the first time they sign in." : "They sign in straight away with this password. Share it with them privately."}
          </span>
        </span>
      </label>
    </div>
  );
}
