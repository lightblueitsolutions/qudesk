"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * TV page (03 §12). Keeps a device secret in local storage; unpaired, it shows a 6-digit
 * pairing code (renewed before its 15 minutes run out) and polls until an admin enters
 * it. Paired, it re-reads its feed every 5 seconds and sends a heartbeat every 30.
 * The call board itself arrives with phase 7; it shows token numbers only.
 */
type Feed = { paired: false } | { paired: true; display_id: string; name: string; layout: string };
type State = { kind: "loading" } | { kind: "code"; code: string; until: number } | { kind: "paired"; name: string } | { kind: "error"; message: string };

const KEY = "qd_tv_device";

function deviceSecret(): string {
  let s = window.localStorage.getItem(KEY);
  if (!s || !/^[0-9a-f]{64}$/.test(s)) {
    const bytes = new Uint8Array(32);
    window.crypto.getRandomValues(bytes);
    s = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    window.localStorage.setItem(KEY, s);
  }
  return s;
}

async function post<T>(action: "pair" | "feed" | "heartbeat", device: string): Promise<T> {
  const r = await fetch("/api/tv", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, device }), cache: "no-store" });
  const body = await r.json();
  if (!r.ok) throw new Error(body?.error ?? "try_again");
  return body as T;
}

export function TvScreen() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const device = useRef<string>("");

  const refresh = useCallback(async () => {
    try {
      const feed = await post<Feed>("feed", device.current);
      if (feed.paired) {
        setState({ kind: "paired", name: feed.name });
        return;
      }
      setState((prev) => {
        if (prev.kind === "code" && prev.until - Date.now() > 60_000) return prev;
        void post<{ code: string; expires_in_seconds: number }>("pair", device.current)
          .then((p) => setState({ kind: "code", code: p.code, until: Date.now() + p.expires_in_seconds * 1000 }))
          .catch(() => setState({ kind: "error", message: "Could not get a pairing code. Retrying…" }));
        return prev.kind === "code" ? prev : { kind: "loading" };
      });
    } catch {
      setState((prev) => (prev.kind === "paired" ? prev : { kind: "error", message: "No connection. Retrying…" }));
    }
  }, []);

  useEffect(() => {
    device.current = deviceSecret();
    const first = window.setTimeout(refresh, 0);
    const poll = window.setInterval(refresh, 5_000);
    const beat = window.setInterval(() => { void post("heartbeat", device.current).catch(() => undefined); }, 30_000);
    const online = () => void refresh();
    window.addEventListener("online", online);
    return () => { window.clearTimeout(first); window.clearInterval(poll); window.clearInterval(beat); window.removeEventListener("online", online); };
  }, [refresh]);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-tv p-10 text-tv-ink">
      {state.kind === "code" ? (
        <>
          <p className="text-h2 text-tv-muted">Pair this screen</p>
          <p className="figures text-[8rem] leading-none font-semibold tracking-[0.2em]" aria-live="polite">{state.code.slice(0, 3)} {state.code.slice(3)}</p>
          <p className="max-w-xl text-center text-h3 text-tv-muted">In QuDesk, open Settings, choose this screen and press Pair, then enter this code. It is valid for 15 minutes.</p>
        </>
      ) : state.kind === "paired" ? (
        <>
          <p className="text-h1 font-semibold">{state.name}</p>
          <p className="text-h3 text-tv-muted">Paired. Calls will show here.</p>
        </>
      ) : state.kind === "error" ? (
        <p className="text-h3 text-tv-muted">{state.message}</p>
      ) : (
        <p className="text-h3 text-tv-muted">Starting…</p>
      )}
    </main>
  );
}
