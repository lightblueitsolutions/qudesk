"use client";

import type { RealtimeChannel } from "@supabase/realtime-js";
import { callSize, stageSize } from "@/lib/derivations/tv-fit";
import { realtimeSocket } from "@/lib/realtime/client";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createT, resolveLabels, type LabelOverrides } from "@/lib/labels/format";
import { formatTimeOf, type TimeFormat } from "@/lib/time/clock";
import { logoUrl, pageAt, pairPages } from "@/lib/tv/brand";
import { tvLine } from "@/lib/tv/phrases";
import { VOICE_FILES } from "@/lib/app-files/files";
import { BuiltInVoice } from "@/lib/tv/built-in-voice";
import { playSound } from "@/lib/tv/play-clip";
import { ownClipUrl, playlist, takeCalls, VoiceQueue, type TenantClip, type VoiceCall } from "@/lib/tv/voice";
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
interface Column { counter_id: string; counter_name: string; counter_number?: number; provider_name: string | null; current: (TvToken & { recall: number }) | null; next: (TvToken & { returning: boolean })[] }
interface Pipeline { id: string; name: string; stages: { position: number; name: string; is_done: boolean; tokens: string[] }[] }
export interface PairedFeed {
  paired: true; display_id: string; name: string; layout: "calls_next_five" | "columns_per_counter" | "calls_only" | "pipeline_board";
  hide_first_stage: boolean; tv_topic: string; now: string; organisation_name: string; location_name: string; time_zone: string; time_format: TimeFormat;
  /** D-0102: the location's logo (brand bucket path) and the display's announcement line. */
  logo_path?: string | null; announcement?: string | null;
  voice: { languages: string[]; repeat: number; clips: TenantClip[]; test_at: string | null };
  labels: { organisation: LabelOverrides | null; location: LabelOverrides | null };
  counters: { id: string; name: string; number: number }[];
  calling: Calling[]; next: Next[]; columns: Column[]; pipelines: Pipeline[];
  cursor: number; calls: (VoiceCall & { counter_name: string; token: string })[];
}
type Feed = { paired: false } | PairedFeed;
/** Tokens in each pipeline's ready (last) stage, keyed by pipeline and token. */
function readyTokens(f: PairedFeed): { list: { key: string; token: string; stage: string; pipeline: string }[] } {
  return { list: f.pipelines.flatMap((p) => p.stages.filter((st) => st.is_done)
    .flatMap((st) => st.tokens.map((tok) => ({ key: `${p.id}|${tok}`, token: tok, stage: st.name, pipeline: p.name })))) };
}

/** The latest call, shown as a full-screen announcement for FLASH_MS (D-0102). */
export interface Announce { token: string; counter_id: string; counter_name: string; at: number; /** Shown above the token; a call says "Now calling". */ label?: string }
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

export function TvScreen() {
  const [view, setView] = useState<View>({ kind: "loading" });
  const [offline, setOffline] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [flashUntil, setFlashUntil] = useState(0);
  const [announce, setAnnounce] = useState<Announce | null>(null);
  const [skew, setSkew] = useState(0);
  const [, setTick] = useState(0);
  const device = useRef("");
  const cursor = useRef<number | null>(null);
  const gap = useRef(true);
  const lastCall = useRef<string | null>(null);
  const readySeen = useRef<Set<string> | null>(null);
  const lastCallAt = useRef<number | null>(null);
  const soundNeedsTap = useRef(false);
  const stale = useNewVersion(process.env.NEXT_PUBLIC_COMMIT_SHA ?? "local");
  const lastTest = useRef<string | null>(null);
  const topic = useRef<string | null>(null);
  const voice = useRef<BuiltInVoice | null>(null);
  const queue = useRef<VoiceQueue<Blob> | null>(null);
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";

  const speak = useCallback((f: PairedFeed, calls: VoiceCall[]) => {
    if (!queue.current) return;
    for (const c of calls) {
      queue.current.enqueue(playlist(c, { base, languages: f.voice.languages, repeat: f.voice.repeat, tenant: f.voice.clips }));
    }
  }, [base]);

  const apply = useCallback((f: PairedFeed) => {
    setSkew(Date.parse(f.now) - stamp());
    // A token newly in a pipeline's ready stage is announced like a call (D-0103); after a
    // gap the baseline resets without announcing (no replay).
    const ready = readyTokens(f);
    const fresh = readySeen.current && !gap.current ? ready.list.filter((r) => !readySeen.current!.has(r.key)) : [];
    readySeen.current = new Set(ready.list.map((r) => r.key));
    const newest = fresh[fresh.length - 1];
    if (newest) setAnnounce({ token: newest.token, counter_id: "", counter_name: newest.stage, label: newest.pipeline, at: stamp() });
    // Voice: only calls after the cursor, and nothing after a gap.
    const t = takeCalls(cursor.current, gap.current, f);
    cursor.current = t.cursor;
    gap.current = false;
    speak(f, t.play);
    // The newest new call is announced on screen too, with or without sound (no replay after a gap).
    const latest = t.play[t.play.length - 1];
    const shown = latest ? f.calls.find((c) => c.seq === latest.seq) : undefined;
    if (shown) setAnnounce({ token: shown.token, counter_id: shown.counter_id, counter_name: shown.counter_name, at: stamp() });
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
    // Asked for once: a TV may then keep its voice when the browser is short of room.
    void navigator.storage?.persist?.().catch(() => undefined);
    const v = new BuiltInVoice({ base, files: VOICE_FILES, store: typeof caches === "undefined" ? undefined : caches });
    voice.current = v;
    queue.current = new VoiceQueue((clips) => v.sounds(clips), playSound);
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
  }, [refresh, base]);

  // An interval, not a timeout re-armed on every render: the 1-second clock re-renders the
  // page, which cleared such a timeout before it fired, so an unpaired TV never saw its
  // pairing and a paired one read only on realtime pings (D-0115).
  useEffect(() => {
    const t = window.setInterval(() => void refresh(), offline ? RETRY_MS : POLL_MS);
    return () => window.clearInterval(t);
  }, [offline, refresh]);

  // A newer deployment is live: reload once the board is quiet (D-0100). Checked every second.
  useEffect(() => {
    if (!stale) return;
    const id = window.setInterval(() => {
      const ok = tvMayReload({
        stale, online: navigator.onLine && !offline, speaking: queue.current?.busy ?? false,
        flashing: flashUntil > stamp() || (announce !== null && stamp() - announce.at < FLASH_MS), lastCallAt: lastCallAt.current, now: stamp(), soundNeedsTap: soundNeedsTap.current,
      });
      if (ok) window.location.reload();
    }, 1_000);
    return () => window.clearInterval(id);
  }, [stale, offline, flashUntil, announce]);

  // The public "changed" ping on this TV's own channel: kinds only, then a re-read.
  const tvTopic = view.kind === "paired" ? view.feed.tv_topic : null;
  useEffect(() => {
    if (!tvTopic) return;
    let pending: ReturnType<typeof setTimeout> | null = null;
    let ch: RealtimeChannel | null = null;
    let stopped = false;
    void realtimeSocket().then((client) => {
      if (!client || stopped) return;
      ch = client.channel(`tv:${tvTopic}`, { config: { private: false } })
        .on("broadcast", { event: "*" }, () => {
          if (pending) return;
          pending = setTimeout(() => { pending = null; void refresh(); }, 150);
        })
        .subscribe();
    });
    return () => {
      stopped = true;
      if (pending) clearTimeout(pending);
      void realtimeSocket().then((client) => { if (ch) void client?.removeChannel(ch); });
    };
  }, [tvTopic, refresh]);

  // The voice this TV needs is kept on the TV itself; what could not be fetched is tried again every minute (D-0401).
  const voiceKey = view.kind === "paired" ? JSON.stringify([view.feed.voice.languages, view.feed.voice.clips.map((c) => c.path)]) : "";
  useEffect(() => {
    if (view.kind !== "paired" || !base) return;
    const { languages, clips } = view.feed.voice;
    const own = clips.filter((c) => languages.includes(c.language)).map((c) => ownClipUrl(base, c));
    let again: number | undefined;
    let stopped = false;
    const keep = async () => {
      const all = await voice.current?.keep(languages, own).catch(() => false);
      if (!all && !stopped) again = window.setTimeout(() => void keep(), 60_000);
    };
    void keep();
    return () => { stopped = true; window.clearTimeout(again); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- again only when the languages or recordings change
  }, [voiceKey, base]);

  if (view.kind !== "paired") {
    return (
      <main className="qd-tvs">
        <div className="qd-tvs__centre">
          {view.kind === "code" ? (
            <>
              <Mark />
              <p className="qd-tvs__title">Pair this screen</p>
              <p className="qd-tvs__code" aria-live="polite">{view.code.slice(0, 3)} {view.code.slice(3)}</p>
              <p className="qd-tvs__muted">In QuDesk, open Settings, choose this screen and press Pair, then enter this code. It is valid for 15 minutes.</p>
            </>
          ) : <><Mark /><p className="qd-tvs__wait">{view.kind === "error" ? view.message : "Starting…"}</p></>}
        </div>
      </main>
    );
  }
  return (
    <TvBoard feed={view.feed} offline={offline} flash={flashUntil > stamp()} now={stamp() + skew} announce={announce} clock={stamp()}
      soundOn={soundOn} onUnlock={() => {
        setSoundOn(true);
        // A short silent play inside the tap unlocks audio for the page.
        const a = new Audio("data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=");
        void a.play().catch(() => undefined);
      }} />
  );
}

/** The size that the numbers of one part get, so that each is seen whole. */
const tok = (size: number) => ({ "--tok": size }) as CSSProperties;
/** A number with a letter and a dash needs a smaller size to stay on one line. */
const long = (token: string | undefined) => (token && token.length > 4 ? "" : undefined);
// eslint-disable-next-line @next/next/no-img-element -- static SVG asset from the design system
const Mark = () => <img src="/brand/qudesk-icon.svg" alt="" width={40} height={40} className="qd-tvs__mark" />;

export function TvBoard({ feed: f, offline, flash, now, soundOn, onUnlock, announce = null, clock }: {
  feed: PairedFeed; offline: boolean; flash: boolean; now: number; soundOn: boolean; onUnlock: () => void;
  /** The latest call and the local time it arrived (TV only; the preview passes none). */
  announce?: Announce | null; clock?: number;
}) {
  const t = useMemo(() => createT(resolveLabels(f.labels.organisation, f.labels.location)), [f.labels]);
  const returning = t("{Returning}");
  const head = f.calling[0];
  const pipelines = f.pipelines.map((p) => ({ ...p, stages: f.hide_first_stage ? p.stages.slice(1) : p.stages }));
  const strip = f.layout !== "pipeline_board" && pipelines.length > 0;
  const logo = logoUrl(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", f.logo_path);
  const local = clock ?? now;
  const fresh = announce !== null && local - announce.at < FLASH_MS ? announce : null;
  // The two-up layout and the pipeline board show each new call as a full-screen announcement;
  // the calls layouts already show the call large and outline it (ux-spec 10.9).
  const overlay = fresh && (f.layout === "columns_per_counter" || f.layout === "pipeline_board") ? fresh : null;
  const langs = f.voice.languages;
  const nowLine = tvLine("now_calling", langs);
  const nextLine = tvLine("next", langs);
  const recallLine = tvLine("recall", langs);
  return (
    <main className="qd-tvs" data-testid="tv">
      <header className="qd-tvs__head">
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- the location's public logo, shown as uploaded
          <img src={logo} alt="" className="qd-tvs__logo" data-testid="tv-logo" />
        ) : null}
        {/* Only the location's name: the organisation's name stays off the TV (D-0117). */}
        <span className="qd-tvs__brand">
          <span className="qd-tvs__brand-name" data-testid="tv-place">{f.location_name}</span>
        </span>
        {offline ? <span className="qd-tvs__offline" role="status">{tvLine("reconnecting", langs)}</span> : null}
        <span className="qd-tvs__clock">{formatTimeOf(new Date(now), f.time_zone, f.time_format)}</span>
      </header>

      {f.layout === "pipeline_board" ? (
        <div className="qd-tvs__body flex-col">
          {pipelines.map((p) => (
            <section key={p.id} className="qd-tvs__stages" data-testid="tv-stages">
              {pipelines.length > 1 ? <span className="qd-tvs__stages-name">{p.name}</span> : null}
              <div className="qd-tvs__stages-row">
                {p.stages.map((s) => (
                  <div key={s.position} className={`qd-tvs__half${s.is_done ? " qd-tvs__half--ready" : ""}`}>
                    <div className="qd-tvs__half-head">
                      <span className={s.is_done ? "qd-tvs__half-name" : "qd-tvs__stage-name"}>{s.name}</span>
                      <span className="qd-tvs__label figures">{s.tokens.length}</span>
                    </div>
                    <div className="qd-tvs__stage-tokens" style={tok(stageSize({ tokens: s.tokens.slice(0, 12), stages: p.stages.length, boards: pipelines.length, line: !!f.announcement, most: s.is_done ? 7 : 5 }))}>
                      {s.tokens.slice(0, 12).map((x) => (
                        <span key={x} className={`qd-tvs__stage-tok${s.is_done ? " qd-tvs__ptok--ready" : ""}${s.is_done && fresh?.token === x ? " qd-tvs__token--new" : ""}`}>{x}</span>
                      ))}
                    </div>
                    {s.tokens.length > 12 ? <span className="qd-tvs__label">+{s.tokens.length - 12}</span> : null}
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : f.layout === "columns_per_counter" ? (
        <SideBySide columns={f.columns} nowLine={nowLine} nextLine={nextLine} recallLine={recallLine} returning={returning} fresh={fresh} elapsed={local} />
      ) : f.layout === "calls_only" ? (
        <div className="qd-tvs__body">
          <section className="qd-tvs__now qd-tvs__now--full" style={tok(callSize(f.calling.slice(0, 3).map((c) => c.token)))}>
            {f.calling.slice(0, 3).map((c, i) => (
              <div key={`${c.token}-${c.counter_id}`} className="flex flex-col items-center gap-2">
                {i === 0 ? <span className="qd-tvs__label">{nowLine}</span> : <span className="qd-tvs__label">&nbsp;</span>}
                <span className={`qd-tvs__token${i === 0 && flash ? " qd-tvs__token--new" : ""}`} data-long={long(c.token)}>{c.token}</span>
                {c.masked ? <span className="qd-tvs__masked">{c.masked}</span> : null}
                <span className="qd-tvs__dest">{c.counter_name}</span>
                {c.recall > 0 ? <span className="qd-tvs__label">{recallLine} {c.recall}</span> : null}
              </div>
            ))}
            {f.calling.length === 0 ? <span className="qd-tvs__label">{nowLine}: —</span> : null}
          </section>
        </div>
      ) : (
        <div className="qd-tvs__body">
          <section className="qd-tvs__now" aria-live="polite">
            <span className="qd-tvs__label">{nowLine}</span>
            <span className={`qd-tvs__token${flash ? " qd-tvs__token--new" : ""}`} data-long={long(head?.token)} data-testid="tv-token">{head?.token ?? "—"}</span>
            {head?.masked ? <span className="qd-tvs__masked">{head.masked}</span> : null}
            {head ? <span className="qd-tvs__dest">{head.counter_name}</span> : null}
            {head && head.recall > 0 ? <span className="qd-tvs__label">{recallLine} {head.recall}</span> : null}
          </section>
          <section className="qd-tvs__next">
            <span className="qd-tvs__label">{nextLine}</span>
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

      {f.announcement ? <Ticker text={f.announcement} /> : null}

      {overlay ? (
        <div className="qd-tvs__call" role="alert" data-testid="tv-call">
          <div className="qd-tvs__call-box">
            <span className="qd-tvs__label">{overlay.label ?? nowLine}</span>
            <span className="qd-tvs__call-token" data-long={long(overlay.token)}>{overlay.token}</span>
            <span className="qd-tvs__call-dest">{overlay.counter_name}</span>
          </div>
        </div>
      ) : null}

      {!soundOn ? <button type="button" className="qd-tvs__unlock" onClick={onUnlock}>{tvLine("tap_for_sound", langs)}</button> : null}
    </main>
  );
}

/**
 * Two counters side by side (D-0102): counter name, who serves there, the token being
 * served and the next four. With more than two counters it pages through them in pairs;
 * a page with a fresh call is held while the call is announced.
 */
function SideBySide({ columns, nowLine, nextLine, recallLine, returning, fresh, elapsed }: {
  columns: Column[]; nowLine: string; nextLine: string; recallLine: string; returning: string; fresh: Announce | null; elapsed: number;
}) {
  const pages = pairPages(columns);
  const pinned = fresh ? pages.findIndex((p) => p.some((c) => c.counter_id === fresh.counter_id)) : null;
  const page = pageAt(pages.length, elapsed, pinned === -1 ? null : pinned);
  const shown = pages[page] ?? [];
  return (
    <div className="qd-tvs__body qd-tvs__duo" data-testid="tv-duo">
      {shown.length === 0 ? <div className="qd-tvs__centre"><span className="qd-tvs__label">{nowLine}: —</span></div> : null}
      {shown.map((c) => {
        const isNew = fresh?.counter_id === c.counter_id;
        return (
          <section key={c.counter_id} className="qd-tvs__half">
            <div>
              <span className="qd-tvs__half-name">{c.counter_name}</span>
              {c.provider_name ? <span className="qd-tvs__half-who">{c.provider_name}</span> : null}
            </div>
            <div className="qd-tvs__half-call">
              <span className="qd-tvs__label">{nowLine}</span>
              <span className={`qd-tvs__half-token${isNew ? " qd-tvs__token--new" : ""}`} data-long={long(c.current?.token)}>{c.current?.token ?? "—"}</span>
              {c.current && c.current.recall > 0 ? <span className="qd-tvs__label">{recallLine} {c.current.recall}</span> : null}
              {c.current?.masked ? <span className="qd-tvs__masked">{c.current.masked}</span> : null}
            </div>
            <span className="qd-tvs__label">{nextLine}</span>
            <ol className="qd-tvs__half-list">
              {c.next.slice(0, 4).map((n) => (
                <li key={n.token} className="qd-tvs__half-row">
                  <span className="qd-tvs__row-token">{n.token}</span>
                  <span className="qd-tvs__row-dest">{[n.masked, n.returning ? returning : null].filter(Boolean).join(" · ")}</span>
                </li>
              ))}
            </ol>
          </section>
        );
      })}
      {pages.length > 1 ? <span className="qd-tvs__pages figures">{page + 1} / {pages.length}</span> : null}
    </div>
  );
}

/** The display's announcement line along the bottom: still when it fits, scrolling slowly when it does not. */
function Ticker({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const [scroll, setScroll] = useState(false);
  useEffect(() => {
    const measure = () => setScroll(!!box.current && !!line.current && line.current.scrollWidth > box.current.clientWidth);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [text]);
  return (
    <div ref={box} className="qd-tvs__ticker" data-testid="tv-ticker">
      <span ref={line} className={`qd-tvs__ticker-text${scroll ? " qd-tvs__ticker-text--scroll" : ""}`}>{text}</span>
    </div>
  );
}
