"use client";

import { useActionState, useEffect, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { ArrowLeft, Eye, EyeOff, Lock, Mail, User } from "lucide-react";
import { requestCode, signInWithPassword, verifyCode, type SignInState } from "@/app/actions/auth";
import { CodeInput } from "./code-input";

const RESEND_AFTER = 30;
const FORGOT_HINT = "Forgot your password? Sign in with a code sent to your email, then change it in My profile.";
const CODE_HINT = "We email a 6-digit code to the address on your account. It works for 10 minutes.";

type View = "password" | "request" | "code";

/** A large sign-in field with a leading icon (D-0151). */
function SignInField({ id, label, icon, error, children }: { id: string; label: string; icon: ReactNode; error?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="qd-signin__label">{label}</label>
      <div className="qd-signin__control">
        {icon}
        {children}
      </div>
      {error ? <p className="qd-signin__error" role="alert">{error}</p> : null}
    </div>
  );
}

function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`qd-input qd-signin__input ${props.className ?? ""}`} />;
}

/**
 * Sign in (ux-spec §10.17, D-0151): username, email or mobile number and the password on
 * one card. "Sign in another way" opens the emailed one-time code tab. Accounts that need a
 * second factor still get the code step after the password. Server logic is unchanged.
 */
export function SignInForm({ notice }: { notice?: string }) {
  const [view, setView] = useState<View>("password");
  const [from, setFrom] = useState<Exclude<View, "code">>("password");
  const [showTabs, setShowTabs] = useState(false);
  const [identifier, setIdentifier] = useState("");
  const [reveal, setReveal] = useState(false);
  const [hint, setHint] = useState(CODE_HINT);
  const [wait, setWait] = useState(0);

  const [pwState, pwAction, pwPending] = useActionState(async (prev: SignInState, fd: FormData) => {
    const r = await signInWithPassword(prev, fd);
    if (r.step === "code") { setFrom("password"); setView("code"); }
    return r;
  }, { step: "password" } as SignInState);
  const [reqState, reqAction, reqPending] = useActionState(async (prev: SignInState, fd: FormData) => {
    const r = await requestCode(prev, fd);
    if (r.step === "code") setView("code");
    return r;
  }, { step: "request_code" } as SignInState);
  const [codeState, codeAction, codePending] = useActionState(async (prev: SignInState, fd: FormData) => {
    const r = await verifyCode(prev, fd);
    if (r.step === "request_code") { setShowTabs(true); setView("request"); }
    return r;
  }, { step: "code" } as SignInState);

  useEffect(() => {
    if (view !== "code") return;
    const started = Date.now();
    const tick = () => setWait(Math.max(0, RESEND_AFTER - Math.floor((Date.now() - started) / 1000)));
    const id = setInterval(tick, 1000);
    const first = setTimeout(tick, 0);
    return () => { clearInterval(id); clearTimeout(first); };
  }, [view, reqState, pwState]);

  const openCodeTab = (text: string) => { setHint(text); setShowTabs(true); setFrom("request"); setView("request"); };

  if (view === "code") {
    const sent = from === "password" ? pwState : reqState;
    return (
      <form action={codeAction}>
        <div>
          <h2 className="font-display text-h2 text-ink">Enter your code</h2>
          <p className="qd-signin__note mt-1">{sent.info}{sent.email ? ` Sent to ${sent.email}.` : ""}</p>
        </div>
        <div>
          <span className="qd-signin__label">6-digit code</span>
          <CodeInput name="code" autoFocus />
          {codeState.step === "code" && codeState.error ? <p className="qd-signin__error" role="alert">{codeState.error}</p> : null}
        </div>
        <button type="submit" className="qd-signin__submit" disabled={codePending}>Sign in</button>
        <button
          type="submit"
          formAction={reqAction}
          formNoValidate
          name="identifier"
          value={identifier}
          className="qd-signin__link"
          disabled={wait > 0 || reqPending || !identifier}
        >
          {wait > 0 ? `Send a new code (${wait} s)` : "Send a new code"}
        </button>
        <button type="button" className="qd-signin__link inline-flex items-center gap-1" onClick={() => setView(from)}>
          <ArrowLeft size={16} aria-hidden /> Back
        </button>
      </form>
    );
  }

  const codeTab = view === "request";
  const tabs = showTabs ? (
    <div className="qd-signin__tabs" role="tablist" aria-label="Sign-in method">
      <button type="button" role="tab" aria-selected={!codeTab} className="qd-signin__tab" onClick={() => setView("password")}>
        Password
      </button>
      <button type="button" role="tab" aria-selected={codeTab} className="qd-signin__tab" onClick={() => openCodeTab(CODE_HINT)}>
        Email code
      </button>
    </div>
  ) : null;

  const identifierField = (error?: string) => (
    <SignInField id="identifier" label="Enter your username, email or mobile number" icon={<User aria-hidden />} error={error}>
      <Input
        id="identifier"
        name="identifier"
        placeholder="Username, email or mobile"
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
    </SignInField>
  );

  if (codeTab) {
    const error = reqState.step === "request_code" ? reqState.error : codeState.step === "request_code" ? codeState.error : undefined;
    return (
      <form action={reqAction}>
        {tabs}
        <p className="qd-signin__note">{hint}</p>
        {identifierField(error)}
        <button type="submit" className="qd-signin__submit inline-flex items-center justify-center gap-2" disabled={reqPending}>
          <Mail size={20} aria-hidden /> Email me a code
        </button>
      </form>
    );
  }

  return (
    <form action={pwAction}>
      {tabs}
      {notice ? <p className="qd-signin__notice">{notice}</p> : null}
      {identifierField()}
      <SignInField id="password" label="Password" icon={<Lock aria-hidden />} error={pwState.error}>
        <Input
          id="password"
          name="password"
          type={reveal ? "text" : "password"}
          placeholder="Your password"
          autoComplete="current-password"
          className="qd-signin__input--eye"
          required
          maxLength={128}
        />
        <button
          type="button"
          className="qd-signin__eye"
          aria-label={reveal ? "Hide" : "Show"}
          aria-pressed={reveal}
          aria-controls="password"
          onClick={() => setReveal((r) => !r)}
        >
          {reveal ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        </button>
      </SignInField>
      <button type="submit" className="qd-signin__submit" disabled={pwPending}>Sign in</button>
      <button type="button" className="qd-signin__link" onClick={() => openCodeTab(FORGOT_HINT)}>
        Forgot password?
      </button>
      {showTabs ? null : (
        <>
          <div className="qd-signin__or" aria-hidden>or</div>
          <button type="button" className="qd-signin__alt" onClick={() => openCodeTab(CODE_HINT)}>
            <Mail aria-hidden /> Sign in another way
          </button>
        </>
      )}
    </form>
  );
}
