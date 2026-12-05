"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createT, resolveLabels, type LabelOverrides } from "@/lib/labels/format";
import { formatTimeOf, type TimeFormat } from "@/lib/time/clock";
import { nowCallingLine } from "@/lib/tv/phrases";
import { clipUrl, playlist, takeCalls, VoiceQueue, type TenantClip, type VoiceCall } from "@/lib/tv/voice";
import { tvMayReload } from "@/lib/version/update";
import { useNewVersion } from "@/components/shell/use-new-version";

/**
 * TV page (03 §12, 06 §8, ux-spec 10.9). Holds a device secret in local storage; unpaired,
 * it shows a 6-digit pairing code and polls until an admin enters it. Paired, it re-reads
 * its feed on every "changed" ping on its own public channel and every 5 seconds, sends a
 * heartbeat every 30, and speaks new calls from recorded clips. After any gap in reads the
 * voice cursor jumps ahead without playing (no replay of missed calls). Token numbers only,
 * unless the display opted in to masked names.
 */
interface TvToken { token: string; number: number; letter: string | null; masked: string | null }
interface Calling extends TvToken { counter_id: string; counter_name: string; recall: number; returning: boolean; called_at: string }
interface Next extends TvToken { counter_id: string; counter_name: string; returning: boolean }
interface Column { counter_id: string; counter_name: string; provider_name: string | null; current: (TvToken & { recall: number }) | null; next: (TvToken & { returning: boolean })[] }
interface Pipeline { id: string; name: string; stages: { position: number; name: string; is_done: boolean; tokens: string[] }[] }
export interface PairedFeed {
  paired: true; display_id: string; name: string; layout: "calls_next_five" | "columns_per_counter" | "calls_only" | "pipeline_board";
  hide_first_stage: boolean; tv_topic: string; now: string; organisation_name: string; location_name: string; time_zone: string; time_format: TimeFormat;
  voice: { languages: string[]; repeat: number; clips: TenantClip[]; test_at: string | null };
  labels: { organisation: LabelOverrides | null; location: LabelOverrides | null };
  counters: { id: string; name: string; number: number }[];
  calling: Calling[]; next: Next[]; columns: Column[]; pipelines: Pipeline[];
  cursor: number; calls: (VoiceCall & { counter_name: string })[];
}
type Feed = { paired: false } | PairedFeed;
type View = { kind: "loading" } | { kind: "code"; code: string; until: number } | { kind: "paired"; feed: PairedFeed } | { kind: "error"; message: string };

const KEY = "qd_tv_device";
const POLL_MS = 5_000;
const RETRY_MS = 3_000;
const BEAT_MS = 30_000;
const FLASH_MS = 6_000;
const stamp = () => Date.now();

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

/** One reusable audio element per clip URL; `play` resolves when the clip ends. */
function makePlayer() {
  const cache = new Map<string, HTMLAudioElement>();
  const get = (url: string) => {
    let a = cache.get(url);
    if (!a) { a = new Audio(url); a.preload = "auto"; cache.set(url, a); }
    return a;
  };
  const play = (url: string) => new Promise<void>((resolve, reject) => {
    const a = get(url);
    a.currentTime = 0;
    const done = () => { a.onended = null; a.onerror = null; resolve(); };
    a.onended = done;
    a.onerror = () => { a.onended = null; a.onerror = null; reject(new Error("clip")); };
    a.play().catch(reject);
  });
  return { play, preload: (urls: string[]) => urls.forEach(get) };
}

export function TvScreen() {
  const [view, setView] = useState<View>({ kind: "loading" });
  const [offline, setOffline] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [flashUntil, setFlashUntil] = useState(0);
  const [skew, setSkew] = useState(0);
  const [, setTick] = useState(0);
  const device = useRef("");
  const cursor = useRef<number | null>(null);
  const gap = useRef(true);
  const lastCall = useRef<string | null>(null);
  const lastCallAt = useRef<number | null>(null);
  const soundNeedsTap = useRef(false);
  const stale = useNewVersion(process.env.NEXT_PUBLIC_COMMIT_SHA ?? "local");
  const lastTest = useRef<string | null>(null);
  const topic = useRef<string | null>(null);
  const player = useRef<ReturnType<typeof makePlayer> | null>(null);
  const queue = useRef<VoiceQueue | null>(null);
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";

  const speak = useCallback((f: PairedFeed, calls: VoiceCall[]) => {
    if (!queue.current) return;
    for (const c of calls) {
      queue.current.enqueue(playlist(c, { base, languages: f.voice.languages, repeat: f.voice.repeat, tenant: f.voice.clips }));
    }
  }, [base]);

  const apply = useCallback((f: PairedFeed) => {
    setSkew(Date.parse(f.now) - stamp());
    // Voice: only calls after the cursor, and nothing after a gap.
    const t = takeCalls(cursor.current, gap.current, f);
    cursor.current = t.cursor;
    gap.current = false;
    speak(f, t.play);
    // Test voice from the display preview, when the request is under a minute old.
    if (f.voice.test_at && f.voice.test_at !== lastTest.current) {
      const fresh = Date.parse(f.now) - Date.parse(f.voice.test_at) < 60_000;
      if (lastTest.current !== null && fresh && f.counters[0]) {
        speak(f, [{ seq: 0, number: 1, letter: null, counter_id: f.counters[0].id, counter_number: f.counters[0].number, recall: 0 }]);
      }
      lastTest.current = f.voice.test_at;
    } else if (lastTest.current === null) {
      lastTest.current = f.voice.test_at ?? "";
    }
    // A new call outlines the token for 6 s.
    const top = f.calling[0];
    const key = top ? `${top.token}|${top.called_at}` : null;
    if (key && key !== lastCall.current && lastCall.current !== null) {
      setFlashUntil(stamp() + FLASH_MS);
      lastCallAt.current = stamp();
    }
    lastCall.current = key ?? "";
    setView({ kind: "paired", feed: f });
  }, [speak]);

  const refresh = useCallback(async () => {
    try {
      const feed = await post<Feed>("feed", device.current);
      setOffline(false);
      if (feed.paired) { apply(feed); return; }
      // Unpaired (or never paired): blank the board and show a pairing code.
      cursor.current = null;
      gap.current = true;
      topic.current = null;
      setView((prev) => {
        if (prev.kind === "code" && prev.until - stamp() > 60_000) return prev;
        void post<{ code: string; expires_in_seconds: number }>("pair", device.current)
          .then((p) => setView({ kind: "code", code: p.code, until: stamp() + p.expires_in_seconds * 1000 }))
          .catch(() => setView({ kind: "error", message: "Could not get a pairing code. Retrying…" }));
        return prev.kind === "code" ? prev : { kind: "loading" };
      });
    } catch {
      gap.current = true;
      setOffline(true);
      setView((prev) => (prev.kind === "paired" ? prev : { kind: "error", message: "No connection. Retrying…" }));
    }
  }, [apply]);

  // Reads: first read, the 5-second poll (3 s while offline), the network coming back.
  useEffect(() => {
    device.current = deviceSecret();
    player.current = makePlayer();
    queue.current = new VoiceQueue(player.current.play);
    const first = window.setTimeout(refresh, 0);
    const beat = window.setInterval(() => { void post("heartbeat", device.current).catch(() => undefined); }, BEAT_MS);
    const online = () => void refresh();
    window.addEventListener("online", online);
    // Sound needs a tap in a plain browser; the TV app allows it without one.
    try {
      const Ctx = window.AudioContext;
      const ctx = new Ctx();
      const state = ctx.state;
      void ctx.close();
      if (state !== "running") {
        soundNeedsTap.current = true;
        window.setTimeout(() => setSoundOn(false), 0);
      }
    } catch { /* no Web Audio: try anyway */ }
    const clock = window.setInterval(() => setTick((n) => n + 1), 1_000);
    return () => { window.clearTimeout(first); window.clearInterval(beat); window.clearInterval(clock); window.removeEventListener("online", online); };
  }, [refresh]);

  useEffect(() => {
    const t = window.setTimeout(() => void refresh(), offline ? RETRY_MS : POLL_MS);
    return () => window.clearTimeout(t);
  });

  // A newer deployment is live: reload once the board is quiet (D-0100). Checked every second.
  useEffect(() => {
    if (!stale) return;
    const id = window.setInterval(() => {
      const ok = tvMayReload({
        stale, online: navigator.onLine && !offline, speaking: queue.current?.busy ?? false,
        flashing: flashUntil > stamp(), lastCallAt: lastCallAt.current, now: stamp(), soundNeedsTap: soundNeedsTap.current,
      });
      if (ok) window.location.reload();
    }, 1_000);
    return () => window.clearInterval(id);
  }, [stale, offline, flashUntil]);

  // The public "changed" ping on this TV's own channel: kinds only, then a re-read.
  const tvTopic = view.kind === "paired" ? view.feed.tv_topic : null;
  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !anon || !tvTopic) return;
    let pending: ReturnType<typeof setTimeout> | null = null;
    const client: SupabaseClient = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const ch = client.channel(`tv:${tvTopic}`, { config: { private: false } })
      .on("broadcast", { event: "*" }, () => {
        if (pending) return;
        pending = setTimeout(() => { pending = null; void refresh(); }, 150);
      })
      .subscribe();
    return () => { if (pending) clearTimeout(pending); void client.removeChannel(ch); };
  }, [tvTopic, refresh]);

  // Preload the clips this TV will say most: phrases, letters, its counters, numbers 1 to 300.
  const preloadKey = view.kind === "paired" ? `${view.feed.voice.languages.join(",")}|${view.feed.counters.map((c) => c.id).join(",")}|${view.feed.voice.clips.length}` : "";
  useEffect(() => {
    if (view.kind !== "paired" || !player.current || !base) return;
    const f = view.feed;
    const keys = ["phrase/token_number", "phrase/please_go_to", "phrase/recall", "phrase/counter", "letter/d", "letter/p",
      ...f.counters.flatMap((c) => [`counter/${c.id}`, `n/${c.number}`])];
    const urls = f.voice.languages.flatMap((l) => keys.map((k) => clipUrl(base, l, k, f.voice.clips)));
    player.current.preload(urls);
    const more = window.setTimeout(() => {
      const nums = Array.from({ length: 300 }, (_, i) => `n/${i + 1}`);
      player.current?.preload(f.voice.languages.flatMap((l) => nums.map((k) => clipUrl(base, l, k, f.voice.clips))));
    }, 5_000);
    return () => window.clearTimeout(more);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-preload only when the clip set changes
  }, [preloadKey, base]);

  if (view.kind !== "paired") {
    return (
      <main className="qd-tvs">
        <div className="qd-tvs__centre">
          {view.kind === "code" ? (
            <>
              <p className="qd-tvs__muted">Pair this screen</p>
              <p className="qd-tvs__code" aria-live="polite">{view.code.slice(0, 3)} {view.code.slice(3)}</p>
              <p className="qd-tvs__muted">In QuDesk, open Settings, choose this screen and press Pair, then enter this code. It is valid for 15 minutes.</p>
            </>
          ) : <p className="qd-tvs__muted">{view.kind === "error" ? view.message : "Starting…"}</p>}
        </div>
      </main>
    );
  }
  return (
    <TvBoard feed={view.feed} offline={offline} flash={flashUntil > stamp()} now={stamp() + skew}
      soundOn={soundOn} onUnlock={() => {
        setSoundOn(true);
        // A short silent play inside the tap unlocks audio for the page.
        const a = new Audio("data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=");
        void a.play().catch(() => undefined);
      }} />
  );
}

export function TvBoard({ feed: f, offline, flash, now, soundOn, onUnlock }: {
  feed: PairedFeed; offline: boolean; flash: boolean; now: number; soundOn: boolean; onUnlock: () => void;
}) {
  const t = useMemo(() => createT(resolveLabels(f.labels.organisation, f.labels.location)), [f.labels]);
  const returning = t("{Returning}");
  const head = f.calling[0];
  const pipelines = f.pipelines.map((p) => ({ ...p, stages: f.hide_first_stage ? p.stages.slice(1) : p.stages }));
  const strip = f.layout !== "pipeline_board" && pipelines.length > 0;
  return (
    <main className="qd-tvs" data-testid="tv">
      <header className="qd-tvs__head">
        <span className="qd-tvs__place">{f.organisation_name} · {f.location_name}</span>
        {offline ? <span className="qd-tvs__offline" role="status">Reconnecting…</span> : null}
        <span className="qd-tvs__clock">{formatTimeOf(new Date(now), f.time_zone, f.time_format)}</span>
      </header>

      {f.layout === "pipeline_board" ? (
        <div className="qd-tvs__body flex-col">
          {pipelines.map((p) => (
            <section key={p.id} className="qd-tvs__board">
              {p.stages.map((s) => (
                <div key={s.position} className="qd-tvs__board-col">
                  <span className="qd-tvs__label">{p.name} · {s.name}</span>
                  <div className="qd-tvs__board-tokens">
                    {s.tokens.map((x) => <span key={x} className={`qd-tvs__ptok${s.is_done ? " qd-tvs__ptok--ready" : ""}`}>{x}</span>)}
                  </div>
                </div>
              ))}
            </section>
          ))}
        </div>
      ) : f.layout === "columns_per_counter" ? (
        <div className="qd-tvs__body">
          <div className="qd-tvs__cols">
            {f.columns.map((c) => (
              <section key={c.counter_id} className="qd-tvs__col">
                <span className="qd-tvs__col-name">{c.counter_name}</span>
                {c.provider_name ? <span className="qd-tvs__label">{c.provider_name}</span> : null}
                <span className="qd-tvs__col-token">{c.current?.token ?? "—"}</span>
                {c.current && c.current.recall > 0 ? <span className="qd-tvs__label">Recall {c.current.recall}</span> : null}
                {c.current?.masked ? <span className="qd-tvs__masked">{c.current.masked}</span> : null}
                <span className="qd-tvs__label mt-[1vw]">Next</span>
                {c.next.map((n) => (
                  <div key={n.token} className="qd-tvs__row">
                    <span className="qd-tvs__row-token">{n.token}</span>
                    <span className="qd-tvs__row-dest">{[n.masked, n.returning ? returning : null].filter(Boolean).join(" · ")}</span>
                  </div>
                ))}
              </section>
            ))}
          </div>
        </div>
      ) : f.layout === "calls_only" ? (
        <div className="qd-tvs__body">
          <section className="qd-tvs__now qd-tvs__now--full">
            {f.calling.slice(0, 3).map((c, i) => (
              <div key={`${c.token}-${c.counter_id}`} className="flex flex-col items-center gap-2">
                {i === 0 ? <span className="qd-tvs__label">{nowCallingLine(f.voice.languages)}</span> : <span className="qd-tvs__label">&nbsp;</span>}
                <span className={`qd-tvs__token${i === 0 && flash ? " qd-tvs__token--new" : ""}`}>{c.token}</span>
                {c.masked ? <span className="qd-tvs__masked">{c.masked}</span> : null}
                <span className="qd-tvs__dest">{c.counter_name}</span>
                {c.recall > 0 ? <span className="qd-tvs__label">Recall {c.recall}</span> : null}
              </div>
            ))}
            {f.calling.length === 0 ? <span className="qd-tvs__label">{nowCallingLine(f.voice.languages)}: —</span> : null}
          </section>
        </div>
      ) : (
        <div className="qd-tvs__body">
          <section className="qd-tvs__now" aria-live="polite">
            <span className="qd-tvs__label">{nowCallingLine(f.voice.languages)}</span>
            <span className={`qd-tvs__token${flash ? " qd-tvs__token--new" : ""}`} data-testid="tv-token">{head?.token ?? "—"}</span>
            {head?.masked ? <span className="qd-tvs__masked">{head.masked}</span> : null}
            {head ? <span className="qd-tvs__dest">{head.counter_name}</span> : null}
            {head && head.recall > 0 ? <span className="qd-tvs__label">Recall {head.recall}</span> : null}
          </section>
          <section className="qd-tvs__next">
            <span className="qd-tvs__label">Next</span>
            {f.next.slice(0, 5).map((n) => (
              <div key={`${n.token}-${n.counter_id}`} className="qd-tvs__row">
                <span className="qd-tvs__row-token">{n.token}{n.masked ? <span className="qd-tvs__masked"> {n.masked}</span> : null}</span>
                <span className="qd-tvs__row-dest">{n.counter_name}{n.returning ? ` · ${returning}` : ""}</span>
              </div>
            ))}
          </section>
        </div>
      )}

      {strip ? (
        <footer className="qd-tvs__strip">
          {pipelines.map((p) => (
            <div key={p.id} className="qd-tvs__pipe">
              {p.stages.map((s) => (
                <span key={s.position} className="flex items-baseline gap-2">
                  <span className="qd-tvs__stage">{s.name}</span>
                  {s.tokens.map((x) => <span key={x} className={`qd-tvs__ptok${s.is_done ? " qd-tvs__ptok--ready" : ""}`}>{x}</span>)}
                </span>
              ))}
            </div>
          ))}
        </footer>
      ) : null}

      {!soundOn ? <button type="button" className="qd-tvs__unlock" onClick={onUnlock}>Tap once to turn on sound</button> : null}
    </main>
  );
}
