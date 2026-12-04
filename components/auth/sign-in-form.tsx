"use client";

import { useActionState, useEffect, useState } from "react";
import { requestCode, signInWithPassword, verifyCode, type SignInState } from "@/app/actions/auth";
import { Field, TextInput } from "@/components/ui/field";
import { CodeInput } from "./code-input";

const RESEND_AFTER = 30;

/** Sign in (ux-spec §10.17): identifier, then password or a one-time code. */
export function SignInForm({ notice }: { notice?: string }) {
  const [pwState, pwAction, pwPending] = useActionState(signInWithPassword, { step: "password" } as SignInState);
  const [reqState, reqAction, reqPending] = useActionState(requestCode, { step: "request_code" } as SignInState);
  const [codeState, codeAction, codePending] = useActionState(verifyCode, { step: "code" } as SignInState);
  const [identifier, setIdentifier] = useState("");
  const [mode, setMode] = useState<"identifier" | "password" | "code">("identifier");
  const [wait, setWait] = useState(0);

  // Server answers move the form to the code step or back to asking for a code.
  const codeStep = pwState.step === "code" || reqState.step === "code";
  const step = codeState.step === "request_code" && codeState.error ? "identifier" : codeStep ? "code" : mode;
  const info = codeStep ? (reqState.step === "code" ? reqState.info : pwState.info) : undefined;
  const email = reqState.email ?? pwState.email;

  useEffect(() => {
    if (step !== "code") return;
    const started = Date.now();
    const tick = () => setWait(Math.max(0, RESEND_AFTER - Math.floor((Date.now() - started) / 1000)));
    const id = setInterval(tick, 1000);
    const first = setTimeout(tick, 0);
    return () => { clearInterval(id); clearTimeout(first); };
  }, [step, reqState, pwState]);

  if (step === "code") {
    return (
      <form action={codeAction} className="flex flex-col gap-4">
        <h1 className="font-display text-h1 text-ink">Enter your code</h1>
        <p className="text-body text-ink-2">{info}{email ? ` Sent to ${email}.` : ""}</p>
        <Field label="6-digit code" error={codeState.error}>
          <CodeInput name="code" autoFocus />
        </Field>
        <button type="submit" className="qd-btn qd-btn--primary qd-btn--lg w-full" disabled={codePending}>Sign in</button>
        <button
          type="submit"
          formAction={reqAction}
          name="identifier"
          value={identifier}
          className="qd-btn qd-btn--ghost w-full"
          disabled={wait > 0 || reqPending || !identifier}
        >
          {wait > 0 ? `Send a new code (${wait} s)` : "Send a new code"}
        </button>
      </form>
    );
  }

  if (step === "password") {
    return (
      <form action={pwAction} className="flex flex-col gap-4">
        <h1 className="font-display text-h1 text-ink">Sign in</h1>
        <input type="hidden" name="identifier" value={identifier} />
        <p className="text-body text-ink-2">
          {identifier}{" "}
          <button type="button" className="text-brand underline" onClick={() => setMode("identifier")}>Change</button>
        </p>
        <Field label="Password" error={pwState.error}>
          <TextInput name="password" type="password" autoComplete="current-password" autoFocus required maxLength={128} />
        </Field>
        <button type="submit" className="qd-btn qd-btn--primary qd-btn--lg w-full" disabled={pwPending}>Sign in</button>
        <button type="submit" formAction={reqAction} formNoValidate className="qd-btn qd-btn--ghost w-full" disabled={reqPending}>
          Email me a code instead
        </button>
      </form>
    );
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => { e.preventDefault(); if (identifier.trim().length >= 3) setMode("password"); }}
    >
      <h1 className="font-display text-h1 text-ink">Sign in</h1>
      {notice ? <p className="text-body text-ink-2">{notice}</p> : null}
      <Field label="Username or email" error={codeState.error ?? reqState.error}>
        <TextInput
          name="identifier"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
          required
          minLength={3}
          maxLength={254}
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
        />
      </Field>
      <button type="submit" className="qd-btn qd-btn--primary qd-btn--lg w-full">Continue</button>
    </form>
  );
}
