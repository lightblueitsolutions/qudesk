"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  allowConnectAction, cancelConnectAction, confirmConnectAction, sendConnectCodeAction, type ConnectState,
} from "@/lib/ai/connect-actions";

interface Who { name: string; username: string; organisation: string; role: string }

/**
 * The steps of the AI connect page (v6.1 §22.2): refusal, second step, Allow screen, Done.
 * Plain words throughout; no error codes and nothing about any other {organisation}.
 */
export function ConnectPanel({ authorizationId, view, appName, redirectUrl, refusal, who, canApp, canEmail }: {
  authorizationId: string; view: "expired" | "redirect" | "refused" | "second_step" | "allow"; appName: string;
  redirectUrl?: string; refusal?: string; who?: Who; canApp: boolean; canEmail: boolean;
}) {
  const router = useRouter();
  const [allowed, allow, allowing] = useActionState(allowConnectAction, {} as ConnectState);
  const [cancelled, cancel, cancelling] = useActionState(cancelConnectAction, {} as ConnectState);
  const [confirmed, confirm, confirming] = useActionState(confirmConnectAction, {} as ConnectState);
  const [sent, send, sending] = useActionState(sendConnectCodeAction, {} as ConnectState);
  const [method, setMethod] = useState<"app" | "email">(canApp ? "app" : "email");

  const goTo = allowed.done?.url ?? cancelled.cancelled ?? redirectUrl;
  useEffect(() => {
    if (!goTo) return;
    const t = setTimeout(() => window.location.assign(goTo), allowed.done ? 1500 : 0);
    return () => clearTimeout(t);
  }, [goTo, allowed.done]);
  useEffect(() => { if (confirmed.confirmed) router.refresh(); }, [confirmed.confirmed, router]);

  const hidden = <input type="hidden" name="authorization_id" value={authorizationId} />;
  const whoBlock = who ? (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-control bg-sunken p-3 text-table" data-testid="connect-who">
      <dt className="text-ink-3">Signed in as</dt><dd className="text-ink">{who.name} <span className="text-ink-3">({who.username})</span></dd>
      <dt className="text-ink-3">Company</dt><dd className="text-ink">{who.organisation}</dd>
      <dt className="text-ink-3">AI app</dt><dd className="text-ink">{appName}</dd>
    </dl>
  ) : null;

  if (allowed.done) {
    return (
      <div className="flex flex-col gap-3" data-testid="connect-done" role="status">
        <h2 className="text-h2 font-semibold text-ink">Connected</h2>
        <p className="text-body text-ink-2">Go back to {allowed.done.appName} to start.</p>
        <a href={allowed.done.url} className="qd-btn qd-btn--primary w-full">Go back to {allowed.done.appName}</a>
      </div>
    );
  }
  if (cancelled.cancelled !== undefined) {
    return <p className="text-body text-ink-2" role="status">Cancelled. Nothing was connected. You can close this page.</p>;
  }
  if (view === "redirect") return <p className="text-body text-ink-2" role="status">Going back to your AI app…</p>;
  if (view === "expired") {
    return <p className="text-body text-ink-2" data-testid="connect-expired">This connection request has expired. Start again from your AI app.</p>;
  }
  if (view === "refused") {
    return (
      <div className="flex flex-col gap-3" data-testid="connect-refused">
        {whoBlock}
        <p className="text-body text-ink" role="alert">{refusal}</p>
        <form action={cancel}>{hidden}<button type="submit" className="qd-btn qd-btn--secondary w-full" disabled={cancelling}>Close</button></form>
      </div>
    );
  }
  if (view === "second_step") {
    return (
      <div className="flex flex-col gap-3" data-testid="connect-second-step">
        {whoBlock}
        <p className="text-body text-ink-2">Your role needs a second step. Confirm it is you before connecting.</p>
        {canApp && canEmail ? (
          <div className="flex gap-2" role="tablist" aria-label="How to confirm">
            <button type="button" role="tab" aria-selected={method === "app"} className={`qd-btn qd-btn--sm ${method === "app" ? "qd-btn--secondary" : "qd-btn--ghost"}`} onClick={() => setMethod("app")}>Authenticator app</button>
            <button type="button" role="tab" aria-selected={method === "email"} className={`qd-btn qd-btn--sm ${method === "email" ? "qd-btn--secondary" : "qd-btn--ghost"}`} onClick={() => setMethod("email")}>Email code</button>
          </div>
        ) : null}
        {!canApp && !canEmail ? (
          <p className="text-body text-ink" role="alert">Set up the authenticator app in My profile first, then connect again.</p>
        ) : (
          <>
            {method === "email" ? (
              <form action={send} className="flex flex-col gap-2">
                {hidden}
                <button type="submit" className="qd-btn qd-btn--secondary" disabled={sending}>Email me a code</button>
                {sent.info ? <p className="text-small text-ink-2" role="status">{sent.info}</p> : null}
                {sent.error ? <p className="text-small text-bad" role="alert">{sent.error}</p> : null}
              </form>
            ) : null}
            <form action={confirm} className="flex flex-col gap-2">
              {hidden}
              <input type="hidden" name="method" value={method} />
              <label className="qd-field">
                <span className="qd-label">{method === "app" ? "6-digit code from the authenticator app" : "6-digit code from the email"}</span>
                <input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required className="qd-input" />
              </label>
              {confirmed.error ? <p className="text-small text-bad" role="alert">{confirmed.error}</p> : null}
              <button type="submit" className="qd-btn qd-btn--primary" disabled={confirming}>Confirm</button>
            </form>
          </>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4" data-testid="connect-allow">
      {whoBlock}
      <p className="text-body text-ink">
        It can see and do what you can in QuDesk, under your role, {who?.role}. Every action is recorded under your name.
        You can disconnect it at any time from your AI Assistant page.
      </p>
      {allowed.error ? <p className="text-small text-bad" role="alert">{allowed.error}</p> : null}
      <div className="flex flex-col gap-2 tablet:flex-row-reverse">
        <form action={allow} className="flex-1">{hidden}<button type="submit" className="qd-btn qd-btn--primary w-full" disabled={allowing || cancelling}>Allow</button></form>
        <form action={cancel} className="flex-1">{hidden}<button type="submit" className="qd-btn qd-btn--secondary w-full" disabled={allowing || cancelling}>Cancel</button></form>
      </div>
    </div>
  );
}
