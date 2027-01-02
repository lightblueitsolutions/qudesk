"use client";

import { useActionState, useEffect, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { ArrowLeft, ChevronRight, Eye, EyeOff, KeyRound, Lock, Mail, Smartphone, User } from "lucide-react";
import { emailInstead, hasMobileWay, requestCode, resendSecondCode, signInWithPassword, verifyApp, verifyCode, type SignInState } from "@/lib/auth/actions";
import { CodeInput } from "./code-input";

const RESEND_AFTER = 30;
/** OTPs per attempt: the first send and two resends. The server allows 3 per account per 5 minutes. */
const MAX_SENDS = 3;
const METHODS_HINT = "Choose how to get a one-time password (OTP).";
const FORGOT_HINT = "Forgot your password? Sign in with a one-time password (OTP), then change it in My profile.";

/**
 * Ways to get a one-time password (D-0154), shown as a list even with one entry. An OTP goes only to the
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
  {
    // Shown while a company uses it (D-0444). The text is the same for everybody, so it tells nothing about an account.
    key: "mobile",
    icon: <Smartphone />,
    title: "Send an OTP to your mobile",
    help: "By SMS or WhatsApp, to the number you confirmed in My profile",
    detail: "If we find your account and its mobile is confirmed, the 6-digit OTP goes there. If not, it goes to its email address. It works for 10 minutes.",
  },
] as const;

type Channel = (typeof OTP_CHANNELS)[number]["key"];
type View = "password" | "methods" | "request" | "code" | "app" | "enrol";

/** A large sign-in field with a leading icon (D-0154). */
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
 * Sign in (ux-spec §10.17, D-0154): username, email or mobile number and the password on
 * one card. "Sign in another way" lists the ways to get a one-time password; choosing one
 * asks for the username, email or mobile number. Accounts that need a second factor still
 * get the code step after the password. Server logic is unchanged.
 */
export function SignInForm() {
  // Asked only when the list opens, so the page itself never waits for the database.
  const [mobileWay, setMobileWay] = useState(false);
  const [view, setView] = useState<View>("password");
  const [from, setFrom] = useState<"password" | "request">("password");
  const [channel, setChannel] = useState<Channel>("email");
  const [identifier, setIdentifier] = useState("");
  const [reveal, setReveal] = useState(false);
  const [hint, setHint] = useState(METHODS_HINT);
  const [wait, setWait] = useState(0);
  const [sends, setSends] = useState(0);
  const [sentAt, setSentAt] = useState(0);
  const [codeError, setCodeError] = useState<string>();
  const [reqError, setReqError] = useState<string>();

  // Second step (v6.1 §5.7): an emailed code, the authenticator app, a backup code, or set up the
  // app. One state holds what the screen shows, so nothing is left over from an earlier attempt.
  const [second, setSecond] = useState<SignInState>({ step: "app" });
  const [backup, setBackup] = useState(false);
  const [notice, setNotice] = useState<string>();
  const toPassword = (why?: string) => { setBackup(false); setNotice(why); setView("password"); };
  const showError = (error?: string) => setSecond((s) => ({ ...s, error }));

  const [, pwAction, pwPending] = useActionState(async (prev: SignInState, fd: FormData) => {
    setNotice(undefined);
    const r = await signInWithPassword(prev, fd);
    if (r.step === "code" || r.step === "app" || r.step === "enrol") { setSecond(r); setBackup(false); setView(r.step); }
    if (r.step === "code") { setFrom("password"); setSends(1); setSentAt(Date.now()); }
    if (r.step === "password") setNotice(r.error);
    return r;
  }, { step: "password" } as SignInState);
  const [reqState, reqAction, reqPending] = useActionState(async (prev: SignInState, fd: FormData) => {
    const r = await requestCode(prev, fd);
    setReqError(r.step === "request_code" ? r.error : undefined);
    if (r.step === "code") { setFrom("request"); setView("code"); setSends((n) => n + 1); setSentAt(Date.now()); setCodeError(undefined); }
    return r;
  }, { step: "request_code" } as SignInState);
  const [, codeAction, codePending] = useActionState(async (prev: SignInState, fd: FormData) => {
    const r = await verifyCode(prev, fd);
    if (r.step === "app") { setSecond(r); setBackup(false); setView("app"); }
    else if (from === "password") { if (r.step === "code") showError(r.error); else toPassword(r.error); }
    else if (r.step === "code") setCodeError(r.error);
    else { setReqError(r.error); setView("request"); }
    return r;
  }, { step: "code" } as SignInState);
  const [, appAction, appPending] = useActionState(async (prev: SignInState, fd: FormData) => {
    const r = await verifyApp(prev, fd);
    if (r.step === "password") toPassword(r.error); else showError(r.error);
    return r;
  }, { step: "app" } as SignInState);
  const [, mailAction, mailPending] = useActionState(async () => {
    const r = await emailInstead();
    if (r.step === "code") { setSecond(r); setFrom("password"); setView("code"); setSends(1); setSentAt(Date.now()); }
    else if (r.step === "password") toPassword(r.error);
    else showError(r.error);
    return r;
  }, { step: "app" } as SignInState);
  const [, againAction, againPending] = useActionState(async () => {
    const r = await resendSecondCode();
    if (r.step === "password") toPassword(r.error);
    else { setSecond((s) => ({ ...r, canBackup: s.canBackup })); setSends((n) => n + 1); setSentAt(Date.now()); }
    return r;
  }, { step: "code" } as SignInState);

  useEffect(() => {
    if (view !== "code") return;
    const tick = () => setWait(Math.max(0, RESEND_AFTER - Math.floor((Date.now() - sentAt) / 1000)));
    const id = setInterval(tick, 1000);
    const first = setTimeout(tick, 0);
    return () => { clearInterval(id); clearTimeout(first); };
  }, [view, sentAt]);

  const openMethods = (text: string) => { setHint(text); setNotice(undefined); setReqError(undefined); setCodeError(undefined); setView("methods"); void hasMobileWay().then(setMobileWay, () => {}); };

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
    const afterPassword = from === "password";
    const sent = afterPassword ? second : reqState;
    const wrong = afterPassword ? second.error : codeError;
    return (
      <form action={codeAction}>
        <div>
          <h2 className="font-display text-h2 font-bold text-ink">Enter the OTP</h2>
          <p className="qd-signin__note mt-1">{sent.info}{sent.email ? ` Sent to ${sent.email}.` : ""}</p>
        </div>
        <div>
          <span className="qd-signin__label">6-digit OTP</span>
          <CodeInput name="code" autoFocus />
          <input type="hidden" name="way" value={channel} />
          {wrong ? <p className="qd-signin__error" role="alert">{wrong}</p> : null}
          {!afterPassword && reqError ? <p className="qd-signin__error" role="alert">{reqError}</p> : null}
        </div>
        <button type="submit" className="qd-signin__submit" disabled={codePending}>Sign in</button>
        {sends < MAX_SENDS ? (
          <button
            type="submit"
            formAction={afterPassword ? againAction : reqAction}
            formNoValidate
            name="identifier"
            value={identifier}
            className="qd-signin__link"
            disabled={wait > 0 || reqPending || againPending || !identifier}
          >
            {wait > 0 ? `Resend OTP in ${wait} s` : "Resend OTP"}
          </button>
        ) : (
          <p className="qd-signin__note text-center">
            That was the last resend.{" "}
            <button type="button" className="text-brand underline" onClick={() => { if (afterPassword) toPassword(); else { setSends(0); openMethods(METHODS_HINT); } }}>Start again</button>
          </p>
        )}
        {afterPassword && second.canBackup ? (
          <button type="button" className="qd-signin__link inline-flex items-center gap-1" onClick={() => { showError(undefined); setBackup(true); setView("app"); }}>
            <KeyRound size={16} aria-hidden /> Use a backup code
          </button>
        ) : null}
        <button type="button" className="qd-signin__link inline-flex items-center gap-1" onClick={() => { if (afterPassword) toPassword(); else setView("request"); }}>
          <ArrowLeft size={16} aria-hidden /> Back
        </button>
      </form>
    );
  }

  if (view === "app" || view === "enrol") {
    const enrol = view === "enrol";
    const { qr, key, error } = second;
    return (
      <form action={appAction}>
        <input type="hidden" name="kind" value={backup ? "backup" : "app"} />
        <div>
          <h2 className="font-display text-h2 font-bold text-ink">
            {enrol ? "Set up your authenticator app" : backup ? "Enter a backup code" : "Enter the code from your authenticator app"}
          </h2>
          <p className="qd-signin__note mt-1">
            {enrol ? "Your role asks for an authenticator app. Scan this QR code with the app (or type the key), then enter the 6-digit code it shows."
              : backup ? "Each backup code works once. Type one of the 10-character codes you saved."
              : "Open the authenticator app on your phone and type the 6-digit code it shows for QuDesk."}
          </p>
        </div>
        {enrol && qr ? (
          <div className="flex flex-col items-center gap-2">
            <div className="rounded-control border border-line bg-white p-2" aria-label="QR code for the authenticator app" role="img" dangerouslySetInnerHTML={{ __html: qr }} />
            {key ? <p className="figures select-all text-center text-small text-ink-2">Key: <span className="font-mono">{key}</span></p> : null}
          </div>
        ) : null}
        <div>
          {backup ? (
            <SignInField id="backup" label="Backup code" icon={<KeyRound aria-hidden />} error={error}>
              <Input id="backup" name="code" autoComplete="off" autoCapitalize="none" spellCheck={false} required minLength={10} maxLength={12} autoFocus />
            </SignInField>
          ) : (
            <>
              <span className="qd-signin__label">6-digit code</span>
              <CodeInput name="code" autoFocus />
              {error ? <p className="qd-signin__error" role="alert">{error}</p> : null}
            </>
          )}
        </div>
        <button type="submit" className="qd-signin__submit" disabled={appPending}>{enrol ? "Turn on and sign in" : "Sign in"}</button>
        {!enrol && second.canEmail && !backup ? (
          <button type="submit" formAction={mailAction} formNoValidate className="qd-signin__link inline-flex items-center gap-1" disabled={mailPending}>
            <Mail size={16} aria-hidden /> Email me a code instead
          </button>
        ) : null}
        {!enrol && second.canBackup ? (
          <button type="button" className="qd-signin__link inline-flex items-center gap-1" onClick={() => { showError(undefined); if (backup && second.step === "code") setView("code"); setBackup((b) => !b); }}>
            {backup ? second.step === "code" ? <><Mail size={16} aria-hidden /> Use the emailed code</> : <><Smartphone size={16} aria-hidden /> Use the authenticator app</> : <><KeyRound size={16} aria-hidden /> Use a backup code</>}
          </button>
        ) : null}
        <button type="button" className="qd-signin__link inline-flex items-center gap-1" onClick={() => toPassword()}>
          <ArrowLeft size={16} aria-hidden /> Start again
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
          {OTP_CHANNELS.filter((c) => c.key === "email" || mobileWay).map((c) => (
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
    return (
      <form action={reqAction}>
        <div>
          <h2 className="font-display text-h2 font-bold text-ink">{c.title}</h2>
          <p className="qd-signin__note mt-1">{c.detail}</p>
        </div>
        <input type="hidden" name="way" value={channel} />
        {identifierField(reqError)}
        <button type="submit" className="qd-signin__submit" disabled={reqPending}>Send OTP</button>
        <button type="button" className="qd-signin__link inline-flex items-center gap-1" onClick={() => openMethods(METHODS_HINT)}>
          <ArrowLeft size={16} aria-hidden /> Other ways to sign in
        </button>
      </form>
    );
  }

  return (
    <form action={pwAction}>
      {identifierField()}
      <SignInField id="password" label="Password" icon={<Lock aria-hidden />} error={notice}>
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
