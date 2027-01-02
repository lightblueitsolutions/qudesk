"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import type { ActionState } from "@/lib/admin/actions";
import { passSecondStepAction, secondStepOffer, sendSecondStepCodeAction, type SecondStepOffer } from "@/lib/auth/second-step-actions";
import { startAuthenticatorAction, type AuthenticatorStart } from "@/lib/auth/two-factor-actions";
import { CodeInput } from "./code-input";

type Way = "app" | "email" | "backup" | "enrol";
const first = (o: SecondStepOffer): Way => (o.app ? "app" : o.email ? "email" : o.enrol ? "enrol" : "backup");

/**
 * The second step for somebody who is signed in (D-0287). On its own page it goes home when
 * done; inside a form (onDone) it stands in for a refused save, which is then sent again.
 */
export function SecondStepForm({ offer, onDone }: { offer: SecondStepOffer; onDone?: () => void }) {
  const [way, setWay] = useState<Way>(first(offer));
  const [sent, setSent] = useState<ActionState & { sentTo?: string }>({});
  const [setup, setSetup] = useState<AuthenticatorStart | null>(null);
  const [busy, start] = useTransition();
  const [state, action, pending] = useActionState(passSecondStepAction, {} as ActionState);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  useEffect(() => { if (state.ok) done.current?.(); }, [state]);
  const begin = () => start(async () => setSetup(await startAuthenticatorAction()));
  const ready = way === "app" || way === "backup" || (way === "email" && !!sent.sentTo) || (way === "enrol" && !!setup);
  const error = state.error ?? sent.error;
  if (offer.passwordFirst) return (
    <p className="text-table text-ink-2" data-testid="second-step">You signed in with an emailed code, so another emailed code is not a second step. Sign out, then sign in with your password. If you do not know it, ask your administrator for a new one.</p>
  );

  return (
    <form action={action} className="flex flex-col gap-3" data-testid="second-step">
      <input type="hidden" name="kind" value={way} />
      {onDone ? null : <input type="hidden" name="then" value="home" />}
      {way === "app" ? <p className="text-table text-ink-2">Enter the 6-digit code from your authenticator app.</p> : null}
      {way === "backup" ? (
        <label className="qd-field"><span className="qd-label">Backup code</span>
          <input name="code" required maxLength={12} autoComplete="off" autoCapitalize="none" className="qd-input font-mono" />
        </label>
      ) : null}
      {way === "email" ? (
        <>
          <p className="text-table text-ink-2">{sent.sentTo ? <>We emailed a 6-digit code to {sent.sentTo}. It works for 10 minutes.</> : "We email you a 6-digit code to confirm it is you."}</p>
          <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm w-fit" disabled={busy} onClick={() => start(async () => setSent(await sendSecondStepCodeAction()))}>
            {sent.sentTo ? "Send another code" : "Email me a code"}
          </button>
        </>
      ) : null}
      {way === "enrol" ? setup ? (
        <>
          <p className="text-table text-ink-2">Scan this with an authenticator app on your phone, then enter the 6-digit code it shows.</p>
          <div className="w-fit rounded-control border border-line bg-white p-2" role="img" aria-label="QR code for the authenticator app" dangerouslySetInnerHTML={{ __html: setup.qr }} />
          <p className="text-caption text-ink-3">Or type this key: <span className="select-all font-mono text-ink-2">{setup.key}</span></p>
          <input type="hidden" name="sealed" value={setup.sealed} />
        </>
      ) : (
        <>
          <p className="text-table text-ink-2">Your role uses an authenticator app: a free app on your phone that shows a new code every 30 seconds.</p>
          <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm w-fit" disabled={busy} onClick={begin}>Set up authenticator app</button>
        </>
      ) : null}
      {ready && way !== "backup" ? <CodeInput key={`${way}${state.at ?? 0}`} name="code" autoFocus /> : null}
      {error ? <p className="text-small text-bad" role="alert">{error}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        {ready ? <button type="submit" className="qd-btn qd-btn--primary" disabled={pending}>Confirm</button> : null}
        {offer.app && way !== "app" ? <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => setWay("app")}>Use the authenticator app</button> : null}
        {offer.email && way !== "email" ? <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => setWay("email")}>Email me a code instead</button> : null}
        {offer.backup && way !== "backup" ? <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => setWay("backup")}>Use a backup code</button> : null}
      </div>
    </form>
  );
}

/** Shown where the database refused something for want of a fresh second step. */
export function FreshStep({ onDone, why }: { onDone: () => void; why: string }) {
  const [offer, setOffer] = useState<SecondStepOffer | null | "failed">(null);
  useEffect(() => { let on = true; void secondStepOffer().then((o) => { if (on) setOffer(o ?? "failed"); }); return () => { on = false; }; }, []);
  return (
    <div className="flex max-w-md flex-col gap-2 rounded-control border border-line bg-sunken p-4" role="group" aria-label="Confirm it is you" data-testid="fresh-step">
      <p className="text-table font-semibold text-ink">Confirm it is you</p>
      <p className="text-caption text-ink-3">{why}</p>
      {offer === "failed" ? <p className="text-small text-bad" role="alert">This could not be loaded. Refresh and try again.</p>
        : offer ? <SecondStepForm offer={offer} onDone={onDone} /> : null}
    </div>
  );
}
