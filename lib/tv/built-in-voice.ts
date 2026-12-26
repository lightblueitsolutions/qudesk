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
interface Pack { list: PackList; soundAt: number; online?: boolean; read: (from: number, to: number, signal: AbortSignal) => Promise<Blob> }

export const VOICE_STORE = "qudesk-voice-v1";
const MP3 = "audio/mpeg";
const keptName = (path: string) => `/kept-voice/${path}`;

/** A clip that is wanted now is given up after 5 seconds, so that the calls behind it are not held back. */
const SOON_MS = 5_000;
/** A whole voice is about 9 MB; a download that takes longer than this hangs. */
const FILE_MS = 20 * 60_000;
/** One round for all languages and recordings. */
const KEEP_MS = 2 * 60 * 60_000;
/** The browser's store answers within this, or the internet is asked as well. */
const STORE_MS = 1_500;
const HOUR = 3_600_000;
/** Rests after a file came whole but broken, or could not be kept; the last one goes on. */
const REST_MS = [60_000, 600_000, HOUR, 24 * HOUR];
/** Rests after a file broke off on its way. A line that never brings it whole must not run all day. */
const BROKE_OFF_MS = [60_000, 600_000, HOUR, HOUR, HOUR, HOUR, HOUR, HOUR, 24 * HOUR];

interface Options {
  base: string; files: Record<string, VoiceFile>; store?: Pick<CacheStorage, "open">; fetch?: typeof fetch;
  now?: () => number; soonMs?: number; storeMs?: number; fileMs?: number;
}
interface Wish { languages: string[]; own: string[] }

export class BuiltInVoice {
  private readonly packs = new Map<string, Promise<Pack>>();
  /** Kept voices that were found whole since this start. */
  private readonly whole = new Set<string>();
  private readonly rests = new Map<string, { times: number; until: number }>();
  /** Opened packs that serve the next calls too. */
  private readonly lasting = new WeakSet<Promise<Pack>>();
  private wish: Wish | null = null;
  private keeping: Promise<boolean> | null = null;
  constructor(private readonly o: Options) {}

  /** The answer's bytes; null when the server did not give the file. Throws when a file that was on its way broke off. */
  private async download(url: string): Promise<ArrayBuffer | null> {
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
      const all = await within(KEEP_MS, this.keepOnce(wish)).catch(() => false);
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
      if (await this.isWhole(store, name, file)) continue;
      if (await this.fetchInto(store, name, appFileUrl(this.o.base, file.path), file.sha256)) {
        this.whole.add(name);
        this.packs.delete(language);
      } else {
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

  /** A TV that lost its power while it wrote can hold a damaged voice. It is looked at once in each start; a damaged one is dropped and fetched again. */
  private async isWhole(store: Cache, name: string, file: VoiceFile): Promise<boolean> {
    const kept = await store.match(name);
    if (!kept) return false;
    if (this.whole.has(name)) return true;
    const sum = await kept.arrayBuffer().then(sha256, () => null);
    // Not readable just now: another copy is fetched, and this one stays until that is here.
    if (sum === null) return false;
    if (sum !== file.sha256) {
      await store.delete(name);
      this.packs.clear();
      return false;
    }
    this.whole.add(name);
    return true;
  }

  /** A TV without room, or a file that comes broken, must not fetch it again every minute. */
  private async fetchInto(store: Cache, name: string, url: string, sum?: string): Promise<boolean> {
    const now = this.o.now ?? Date.now;
    const rest = this.rests.get(name);
    if (rest && now() < rest.until) return false;
    let rests = BROKE_OFF_MS;
    try {
      const bytes = await this.download(url);
      if (!bytes) return false;
      rests = REST_MS;
      if (sum && (await sha256(bytes)) !== sum) throw new Error("broken");
      await store.put(name, new Response(bytes));
      this.rests.delete(name);
      return true;
    } catch {
      const times = (rest?.times ?? 0) + 1;
      this.rests.set(name, { times, until: now() + rests[Math.min(times, rests.length) - 1]! });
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
      // Opened anew for the next call: a voice that did not open in this time, and one from the internet
      // on a screen that keeps voices, because the kept one may answer by then.
      for (const [language, p] of this.packs) if (!this.lasting.has(p)) this.packs.delete(language);
      limit.clear();
    }
  }

  private async sound(clip: ClipRef, signal: AbortSignal): Promise<Blob | null> {
    const { own } = clip;
    if (own) {
      return this.keptOr(this.kept((s) => s.match(own)), async () => {
        const res = await (this.o.fetch ?? fetch)(own, { signal });
        return res.ok ? await res.blob() : null;
      });
    }
    const pack = await this.pack(clip.language, signal);
    const at = pack.list.clips[clip.key];
    return at ? await pack.read(pack.soundAt + at[0], pack.soundAt + at[0] + at[1], signal) : null;
  }

  private pack(language: string, signal: AbortSignal): Promise<Pack> {
    let p = this.packs.get(language);
    if (!p) {
      const opening = this.open(language, signal);
      p = opening;
      this.packs.set(language, opening);
      opening.then((v) => { if (!v.online || !this.o.store) this.lasting.add(opening); }, () => { if (this.packs.get(language) === opening) this.packs.delete(language); });
    }
    return p;
  }

  /** What the TV keeps, else what the internet has. A store that is slow or hangs holds nothing back: then both are asked and the first one counts. */
  private async keptOr<T>(kept: Promise<T | null>, online: () => Promise<T | null>): Promise<T | null> {
    const limit = timeLimit(this.o.storeMs ?? STORE_MS);
    const quick = await Promise.race([kept, limit.over]);
    limit.clear();
    if (quick) return quick;
    const both = [kept, online().catch(() => null)];
    return new Promise((done) => {
      for (const one of both) void one.then((v) => { if (v) done(v); });
      void Promise.all(both).then(() => done(null));
    });
  }

  private async open(language: string, signal: AbortSignal): Promise<Pack> {
    const file = this.o.files[language];
    const here = async () => (file && (await fromBlob(await this.kept((s) => s.match(keptName(file.path))))))
      || fromBlob(await this.kept((s) => this.older(s, language)));
    const pack = await this.keptOr(here(), async () => (file ? this.openOnline(file, signal) : null));
    if (!pack) throw new Error("no voice");
    return pack;
  }

  private async openOnline(file: VoiceFile, signal: AbortSignal): Promise<Pack> {
    const read: Pack["read"] = async (from, to, stop) => {
      const res = await (this.o.fetch ?? fetch)(appFileUrl(this.o.base, file.path), { headers: { Range: `bytes=${from}-${to - 1}` }, signal: stop });
      if (!res.ok) throw new Error("voice");
      const part = await res.blob();
      // A server that does not know parts sends the whole file.
      return res.status === 206 ? part.slice(0, part.size, MP3) : part.slice(from, to, MP3);
    };
    return { ...readList(new Uint8Array(await (await read(0, file.listBytes, signal)).arrayBuffer())), online: true, read };
  }

  private async older(store: Cache, language: string): Promise<Response | undefined> {
    const k = (await store.keys()).find((r) => isVoiceOf(r.url, language));
    return k && store.match(k);
  }
}

const isVoiceOf = (url: string, language: string) => new URL(url).pathname.startsWith(keptName(`voice/${language}-`));

/** A kept voice, opened; null when there is none or it breaks off. */
async function fromBlob(blob: Blob | null): Promise<Pack | null> {
  if (!blob) return null;
  try {
    const head = new DataView(await blob.slice(4, 8).arrayBuffer()).getUint32(0, true);
    const opened = readList(new Uint8Array(await blob.slice(0, 8 + head).arrayBuffer()));
    const end = Math.max(...Object.values(opened.list.clips).map(([at, length]) => at + length));
    return blob.size === opened.soundAt + end ? { ...opened, read: async (a, b) => blob.slice(a, b, MP3) } : null;
  } catch {
    return null;
  }
}

/** Work on the browser's store that never ends must not stop the next try. */
async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  const limit = timeLimit(ms);
  try {
    return await Promise.race([work, limit.over.then(() => { throw new Error("too long"); })]);
  } finally {
    limit.clear();
  }
}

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
