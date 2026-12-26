"use client";

import { useCallback, useEffect, useRef, useState } from "react";

declare global {
  interface Window {
    turnstile?: { render: (el: HTMLElement, o: Record<string, unknown>) => string | undefined; remove: (id: string) => void };
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** A slow phone line still loads it in this time; a blocked one never does. */
const PATIENCE_MS = 15_000;

/** One script for the page. A failed one is taken away, so that the next try really asks again. */
let loading: Promise<void> | null = null;
function loadScript(nonce?: string): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    if (nonce) s.nonce = nonce;
    const fail = () => { clearTimeout(timer); s.remove(); loading = null; reject(new Error("robot check")); };
    const timer = setTimeout(fail, PATIENCE_MS);
    s.onload = () => { clearTimeout(timer); if (window.turnstile) resolve(); else fail(); };
    s.onerror = fail;
    document.head.appendChild(s);
  });
  return loading;
}

/**
 * The robot check (Cloudflare Turnstile). When its script does not come, or it reports a fault,
 * the visitor is told so and can try again or call (D-0382). A token works once: give the
 * component a new `key` for the next one.
 */
export function RobotCheck({ siteKey, nonce, phone, onToken }: { siteKey: string; nonce?: string; phone: string | null; onToken: (token: string | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const tell = useRef(onToken);
  useEffect(() => { tell.current = onToken; });

  useEffect(() => {
    let alive = true;
    let id: string | undefined;
    const fail = () => { if (alive) { tell.current(null); setState("failed"); } };
    loadScript(nonce).then(() => {
      if (!alive || !box.current) return;
      id = window.turnstile!.render(box.current, {
        sitekey: siteKey, callback: (token: string) => tell.current(token), "expired-callback": () => tell.current(null),
        "error-callback": () => { fail(); return true; }, "unsupported-callback": fail,
      });
      if (id) setState("ready"); else fail();
    }).catch(fail);
    return () => { alive = false; if (id) window.turnstile?.remove(id); };
  }, [siteKey, nonce, attempt]);

  const again = useCallback(() => { setState("loading"); setAttempt((n) => n + 1); }, []);
  return (
    <div className="flex flex-col gap-2">
      <div ref={box} hidden={state === "failed"} />
      {state === "loading" ? <p role="status" className="text-table text-ink-3">Loading the check that you are a person…</p> : null}
      {state === "failed" ? (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-md border border-warn bg-warn-bg p-3 text-table" data-testid="robot-check-failed">
          <span>The check that you are a person did not load. Your details are still here.</span>
          <span className="flex flex-wrap items-center gap-2">
            <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={again}>Try again</button>
            {phone ? <a className="qd-btn qd-btn--ghost qd-btn--sm figures" href={`tel:${phone.replace(/[^\d+]/g, "")}`}>Call {phone}</a> : null}
          </span>
        </div>
      ) : null}
    </div>
  );
}
