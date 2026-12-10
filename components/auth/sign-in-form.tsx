"use client";

import { useActionState, useEffect, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { ArrowLeft, ChevronRight, Eye, EyeOff, Lock, Mail, User } from "lucide-react";
import { requestCode, signInWithPassword, verifyCode, type SignInState } from "@/app/actions/auth";
import { CodeInput } from "./code-input";

const RESEND_AFTER = 30;
/** OTPs per attempt: the first send and two resends. The server allows 3 per account per 5 minutes. */
const MAX_SENDS = 3;
const METHODS_HINT = "Choose how to get a one-time password (OTP).";
const FORGOT_HINT = "Forgot your password? Sign in with a one-time password (OTP), then change it in My profile.";

/**
 * Ways to get a one-time password (D-0151). Only email exists today: the list is shown even
 * with one entry so SMS or WhatsApp can be added as rows later. An OTP goes only to the
 * matching contact already on the account.
 */
const OTP_CHANNELS = [
  {
    key: "email",
    icon: <Mail />,
    title: "Send an OTP via email",
    help: "To the email address on your account",
    detail: "If we find your account, we email a 6-digit OTP to its address. It works for 10 minutes.",
  },
] as const;

type Channel = (typeof OTP_CHANNELS)[number]["key"];
type View = "password" | "methods" | "request" | "code";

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
 * one card. "Sign in another way" lists the ways to get a one-time password; choosing one
 * asks for the username, email or mobile number. Accounts that need a second factor still
 * get the code step after the password. Server logic is unchanged.
 */
export function SignInForm({ notice }: { notice?: string }) {
  const [view, setView] = useState<View>("password");
  const [from, setFrom] = useState<"password" | "request">("password");
  const [channel, setChannel] = useState<Channel>("email");
  const [identifier, setIdentifier] = useState("");
  const [reveal, setReveal] = useState(false);
  const [hint, setHint] = useState(METHODS_HINT);
  const [wait, setWait] = useState(0);
  const [sends, setSends] = useState(0);

  const [pwState, pwAction, pwPending] = useActionState(async (prev: SignInState, fd: FormData) => {
    const r = await signInWithPassword(prev, fd);
    if (r.step === "code") { setFrom("password"); setView("code"); setSends(1); }
    return r;
  }, { step: "password" } as SignInState);
  const [reqState, reqAction, reqPending] = useActionState(async (prev: SignInState, fd: FormData) => {
    const r = await requestCode(prev, fd);
    if (r.step === "code") { setView("code"); setSends((n) => n + 1); }
    return r;
  }, { step: "request_code" } as SignInState);
  const [codeState, codeAction, codePending] = useActionState(async (prev: SignInState, fd: FormData) => {
    const r = await verifyCode(prev, fd);
    if (r.step === "request_code") { setFrom("request"); setView("request"); }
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

  const openMethods = (text: string) => { setHint(text); setView("methods"); };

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

  if (view === "code") {
    const sent = from === "password" ? pwState : reqState;
    return (
      <form action={codeAction}>
        <div>
          <h2 className="font-display text-h2 font-bold text-ink">Enter the OTP</h2>
          <p className="qd-signin__note mt-1">{sent.info}{sent.email ? ` Sent to ${sent.email}.` : ""}</p>
        </div>
        <div>
          <span className="qd-signin__label">6-digit OTP</span>
          <CodeInput name="code" autoFocus />
          {codeState.step === "code" && codeState.error ? <p className="qd-signin__error" role="alert">{codeState.error}</p> : null}
          {reqState.step === "request_code" && reqState.error ? <p className="qd-signin__error" role="alert">{reqState.error}</p> : null}
        </div>
        <button type="submit" className="qd-signin__submit" disabled={codePending}>Sign in</button>
        {sends < MAX_SENDS ? (
          <button
            type="submit"
            formAction={reqAction}
            formNoValidate
            name="identifier"
            value={identifier}
            className="qd-signin__link"
            disabled={wait > 0 || reqPending || !identifier}
          >
            {wait > 0 ? `Resend OTP in ${wait} s` : "Resend OTP"}
          </button>
        ) : (
          <p className="qd-signin__note text-center">
            That was the last resend.{" "}
            <button type="button" className="text-brand underline" onClick={() => { setSends(0); openMethods(METHODS_HINT); }}>Start again</button>
          </p>
        )}
        <button type="button" className="qd-signin__link inline-flex items-center gap-1" onClick={() => setView(from)}>
          <ArrowLeft size={16} aria-hidden /> Back
        </button>
      </form>
    );
  }

  if (view === "methods") {
    return (
      <div className="flex flex-col gap-5">
        <div>
          <h2 className="font-display text-h2 font-bold text-ink">Sign in another way</h2>
          <p className="qd-signin__note mt-1">{hint}</p>
        </div>
        <ul className="flex flex-col gap-3" aria-label="Ways to sign in">
          {OTP_CHANNELS.map((c) => (
            <li key={c.key}>
              <button type="button" className="qd-signin__method" onClick={() => { setChannel(c.key); setSends(0); setView("request"); }}>
                <span className="qd-signin__method-icon" aria-hidden>{c.icon}</span>
                <span className="qd-signin__method-text">
                  <span className="qd-signin__method-title">{c.title}</span>
                  <span className="qd-signin__method-help">{c.help}</span>
                </span>
                <ChevronRight className="qd-signin__method-go" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="qd-signin__link inline-flex items-center gap-1" onClick={() => setView("password")}>
          <ArrowLeft size={16} aria-hidden /> Back to password
        </button>
      </div>
    );
  }

  if (view === "request") {
    const c = OTP_CHANNELS.find((x) => x.key === channel) ?? OTP_CHANNELS[0];
    const error = reqState.step === "request_code" ? reqState.error : codeState.step === "request_code" ? codeState.error : undefined;
    return (
      <form action={reqAction}>
        <div>
          <h2 className="font-display text-h2 font-bold text-ink">{c.title}</h2>
          <p className="qd-signin__note mt-1">{c.detail}</p>
        </div>
        {identifierField(error)}
        <button type="submit" className="qd-signin__submit" disabled={reqPending}>Send OTP</button>
        <button type="button" className="qd-signin__link inline-flex items-center gap-1" onClick={() => openMethods(METHODS_HINT)}>
          <ArrowLeft size={16} aria-hidden /> Other ways to sign in
        </button>
      </form>
    );
  }

  return (
    <form action={pwAction}>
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
      <button type="button" className="qd-signin__link" onClick={() => openMethods(FORGOT_HINT)}>
        Forgot password?
      </button>
      <div className="qd-signin__or" aria-hidden>or</div>
      <button type="button" className="qd-signin__alt" onClick={() => openMethods(METHODS_HINT)}>
        <Mail aria-hidden /> Sign in another way
      </button>
    </form>
  );
}
