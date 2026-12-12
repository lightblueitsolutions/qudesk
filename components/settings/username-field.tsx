"use client";

import { useEffect, useState } from "react";
import { Check, LoaderCircle, X } from "lucide-react";
import { usernameAvailableAction } from "@/lib/admin/actions";
import { Field } from "@/components/ui/field";
import { isValidUsername, USERNAME_HELP, USERNAME_PATTERN } from "@/lib/validation/username";

type Check = "idle" | "checking" | "available" | "taken" | "format" | "busy";

/**
 * Username with a live check across the whole product, 300 ms after typing stops
 * (07 §3.2; D-0137). For an existing account, `was` is the current username: keeping it
 * needs no check, and a change is saved first when the sheet is saved.
 */
export function UsernameField({ was, error, disabled }: { was?: string; error?: string; disabled?: boolean }) {
  const [value, setValue] = useState(was ?? "");
  const [result, setResult] = useState<{ v: string; r: Check } | null>(null);
  const v = value.trim().toLowerCase();
  const same = !!was && v === was;
  const wellFormed = isValidUsername(v);
  const ask = !!v && !same && !disabled && wellFormed;

  useEffect(() => {
    if (!ask) return;
    let live = true;
    const t = setTimeout(() => { void usernameAvailableAction(v).then((r) => { if (live) setResult({ v, r }); }); }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [v, ask]);

  const check: Check = !v || same || disabled ? "idle" : !wellFormed ? "format" : result?.v === v ? result.r : "checking";

  const help = check === "available" ? <span className="inline-flex items-center gap-1 text-ok"><Check size={13} aria-hidden />Available</span>
    : check === "taken" ? <span className="inline-flex items-center gap-1 text-bad"><X size={13} aria-hidden />Taken. Usernames are unique across QuDesk.</span>
    : check === "checking" ? <span className="inline-flex items-center gap-1"><LoaderCircle size={13} aria-hidden className="animate-spin" />Checking…</span>
    : check === "format" ? `Use ${USERNAME_HELP[0]!.toLowerCase()}${USERNAME_HELP.slice(1)}`
    : same ? "Change it and save; sign-in uses the new one at once."
    : `${USERNAME_HELP} Unique across QuDesk.`;

  return (
    <Field label="Username" help={<span aria-live="polite">{help}</span>} error={error}>
      {was ? <input type="hidden" name="username_was" value={was} /> : null}
      <input
        name="username" value={value} onChange={(e) => setValue(e.target.value.toLowerCase())}
        required disabled={disabled} pattern={USERNAME_PATTERN} autoCapitalize="none" autoComplete="off" spellCheck={false}
        className="qd-input"
      />
    </Field>
  );
}
