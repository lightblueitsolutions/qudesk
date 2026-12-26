import { appFileUrl, type VoiceFile } from "@/lib/app-files/files";
import type { ClipRef } from "./voice";
import { readList, type PackList } from "./voice-pack";

/**
 * The sound of every clip a screen needs (D-0401). A TV keeps the whole built-in voice of its
 * languages and the organisation's own recordings in the browser's own store, so a call that
 * reaches the TV is spoken even when the voice cannot be fetched at that moment. Until a new
 * voice is here complete, the TV goes on with the one it has. A screen that only tries the
 * voice keeps nothing and reads just the clips it plays.
 */
interface Pack { list: PackList; soundAt: number; read: (from: number, to: number, signal: AbortSignal) => Promise<Blob> }

export const VOICE_STORE = "qudesk-voice-v1";
const MP3 = "audio/mpeg";
const keptName = (path: string) => `/kept-voice/${path}`;

/** A clip that is wanted now is given up after 5 seconds, so that the calls behind it are not held back. */
const SOON_MS = 5_000;
/** A whole voice is about 9 MB; a download that takes longer than this hangs. */
const FILE_MS = 5 * 60_000;
/** After a file came but could not be kept: 1 minute, 10 minutes, 1 hour, then once a day. */
const REST_MS = [60_000, 600_000, 3_600_000, 86_400_000];

interface Options {
  base: string; files: Record<string, VoiceFile>; store?: Pick<CacheStorage, "open">; fetch?: typeof fetch;
  now?: () => number; soonMs?: number; fileMs?: number;
}
interface Wish { languages: string[]; own: string[] }

export class BuiltInVoice {
  private readonly packs = new Map<string, Promise<Pack>>();
  private readonly rests = new Map<string, { times: number; until: number }>();
  private wish: Wish | null = null;
  private keeping: Promise<boolean> | null = null;
  constructor(private readonly o: Options) {}

  /** The answer's bytes; null when the server did not give the file. Throws when a file that was on its way broke off. */
  private async whole(url: string): Promise<ArrayBuffer | null> {
    const limit = timeLimit(this.o.fileMs ?? FILE_MS);
    try {
      // Past the browser's own cache: a broken copy there would come back each time.
      const res = await (this.o.fetch ?? fetch)(url, { cache: "no-store", signal: limit.signal }).catch(() => null);
      return res?.ok ? await res.arrayBuffer() : null;
    } finally {
      limit.clear();
    }
  }

  /**
   * Fetches what these languages and recordings need and is not here yet, and drops what no
   * longer serves. True when all of it is here. One run at a time, always for the newest wish.
   */
  async keep(languages: string[], own: string[]): Promise<boolean> {
    this.wish = { languages, own };
    this.keeping ??= this.keepNewest().finally(() => { this.keeping = null; });
    return this.keeping;
  }

  private async keepNewest(): Promise<boolean> {
    for (;;) {
      const wish = this.wish!;
      const all = await this.keepOnce(wish).catch(() => false);
      if (wish === this.wish) return all;
    }
  }

  private async keepOnce(wish: Wish): Promise<boolean> {
    if (!this.o.store) return false;
    const store = await this.o.store.open(VOICE_STORE);
    const wanted = new Set<string>();
    let all = true;
    // The built-in voices first: a recording that does not come must not hold them back.
    for (const language of wish.languages) {
      const file = this.o.files[language];
      if (!file) continue;
      const name = keptName(file.path);
      wanted.add(name);
      if (await store.match(name)) continue;
      if (await this.fetchInto(store, name, appFileUrl(this.o.base, file.path), file.sha256)) this.packs.delete(language);
      else {
        all = false;
        for (const k of await store.keys()) if (isVoiceOf(k.url, language)) wanted.add(new URL(k.url).pathname);
      }
      if (wish !== this.wish) return false;
    }
    for (const url of wish.own) {
      wanted.add(url);
      if (!(await store.match(url)) && !(await this.fetchInto(store, url, url))) all = false;
      if (wish !== this.wish) return false;
    }
    for (const k of await store.keys()) if (!wanted.has(k.url) && !wanted.has(new URL(k.url).pathname)) await store.delete(k);
    return all;
  }

  /** A TV without room, or a file that comes broken, must not fetch it again every minute. */
  private async fetchInto(store: Cache, name: string, url: string, sum?: string): Promise<boolean> {
    const now = this.o.now ?? Date.now;
    const rest = this.rests.get(name);
    if (rest && now() < rest.until) return false;
    try {
      const bytes = await this.whole(url);
      if (!bytes) return false;
      if (sum && (await sha256(bytes)) !== sum) throw new Error("broken");
      await store.put(name, new Response(bytes));
      this.rests.delete(name);
      return true;
    } catch {
      const times = (rest?.times ?? 0) + 1;
      this.rests.set(name, { times, until: now() + REST_MS[Math.min(times, REST_MS.length) - 1]! });
      return false;
    }
  }

  /** What is kept under this name. A browser whose store does not work counts as one that keeps nothing. */
  private async kept(find: (store: Cache) => Promise<Response | undefined>): Promise<Blob | null> {
    try {
      const res = this.o.store && (await find(await this.o.store.open(VOICE_STORE)));
      return res ? await res.blob() : null;
    } catch {
      return null;
    }
  }

  /**
   * The sounds of one call, in order; null for a clip that is neither here nor within reach.
   * They are fetched together before the first one is played, and all of them have 5 seconds.
   */
  async sounds(clips: ClipRef[]): Promise<(Blob | null)[]> {
    const limit = timeLimit(this.o.soonMs ?? SOON_MS);
    const once = new Map<string, Promise<Blob | null>>();
    try {
      return await Promise.all(clips.map((c) => {
        const id = c.own ?? `${c.language}/${c.key}`;
        const sound = once.get(id) ?? Promise.race([this.sound(c, limit.signal).catch(() => null), limit.over]);
        once.set(id, sound);
        return sound;
      }));
    } finally {
      limit.clear();
    }
  }

  private async sound(clip: ClipRef, signal: AbortSignal): Promise<Blob | null> {
    const { own } = clip;
    if (own) {
      const kept = await this.kept((s) => s.match(own));
      if (kept) return kept;
      const res = await (this.o.fetch ?? fetch)(own, { signal });
      return res.ok ? await res.blob() : null;
    }
    const pack = await this.pack(clip.language, signal);
    const at = pack.list.clips[clip.key];
    return at ? await pack.read(pack.soundAt + at[0], pack.soundAt + at[0] + at[1], signal) : null;
  }

  private pack(language: string, signal: AbortSignal): Promise<Pack> {
    let p = this.packs.get(language);
    if (!p) {
      p = this.open(language, signal);
      this.packs.set(language, p);
      p.catch(() => this.packs.delete(language));
    }
    return p;
  }

  private async open(language: string, signal: AbortSignal): Promise<Pack> {
    const file = this.o.files[language];
    const blob = await this.kept(async (s) => (file && (await s.match(keptName(file.path)))) || this.older(s, language));
    if (blob) {
      const head = new DataView(await blob.slice(4, 8).arrayBuffer()).getUint32(0, true);
      return { ...readList(new Uint8Array(await blob.slice(0, 8 + head).arrayBuffer())), read: async (a, b) => blob.slice(a, b, MP3) };
    }
    if (!file) throw new Error("no voice");
    const read: Pack["read"] = async (from, to, stop) => {
      const res = await (this.o.fetch ?? fetch)(appFileUrl(this.o.base, file.path), { headers: { Range: `bytes=${from}-${to - 1}` }, signal: stop });
      if (!res.ok) throw new Error("voice");
      const part = await res.blob();
      // A server that does not know parts sends the whole file.
      return res.status === 206 ? part.slice(0, part.size, MP3) : part.slice(from, to, MP3);
    };
    return { ...readList(new Uint8Array(await (await read(0, file.listBytes, signal)).arrayBuffer())), read };
  }

  private async older(store: Cache, language: string): Promise<Response | undefined> {
    const k = (await store.keys()).find((r) => isVoiceOf(r.url, language));
    return k && store.match(k);
  }
}

const isVoiceOf = (url: string, language: string) => new URL(url).pathname.startsWith(keptName(`voice/${language}-`));

/** A signal that stops a request after this time, and an answer for work that no signal can stop. */
function timeLimit(ms: number) {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const over = new Promise<null>((done) => { timer = setTimeout(() => { stop.abort(); done(null); }, ms); });
  return { signal: stop.signal, over, clear: () => clearTimeout(timer) };
}

async function sha256(bytes: ArrayBuffer): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}
