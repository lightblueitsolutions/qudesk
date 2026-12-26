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
interface Pack { list: PackList; soundAt: number; read: (from: number, to: number) => Promise<Blob> }

export const VOICE_STORE = "qudesk-voice-v1";
const MP3 = "audio/mpeg";
const keptName = (path: string) => `/kept-voice/${path}`;

export class BuiltInVoice {
  private readonly packs = new Map<string, Promise<Pack>>();
  private readonly o: { base: string; files: Record<string, VoiceFile>; store?: Pick<CacheStorage, "open">; fetch?: typeof fetch };
  constructor(o: BuiltInVoice["o"]) { this.o = o; }

  private get(url: string, init?: RequestInit) { return (this.o.fetch ?? fetch)(url, init); }
  /** For a clip that is wanted now: after 5 seconds it is given up, so that the calls behind it are not held back. */
  private soon(url: string, init?: RequestInit) { return this.get(url, { ...init, signal: AbortSignal.timeout?.(5_000) }); }

  /** Fetches what these languages and recordings need and is not here yet, and drops what no longer serves. True when all of it is here. */
  async keep(languages: string[], own: string[]): Promise<boolean> {
    if (!this.o.store) return false;
    const store = await this.o.store.open(VOICE_STORE);
    let all = true;
    const wanted = new Set<string>();
    for (const url of own) {
      wanted.add(url);
      if (await store.match(url)) continue;
      const res = await this.get(url).catch(() => null);
      if (res?.ok) await store.put(url, res);
      else all = false;
    }
    for (const language of languages) {
      const file = this.o.files[language];
      if (!file) continue;
      wanted.add(keptName(file.path));
      if (await store.match(keptName(file.path))) continue;
      const bytes = await this.get(appFileUrl(this.o.base, file.path)).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
      if (!bytes || (await sha256(bytes)) !== file.sha256) {
        all = false;
        for (const k of await store.keys()) if (isVoiceOf(k.url, language)) wanted.add(new URL(k.url).pathname);
        continue;
      }
      await store.put(keptName(file.path), new Response(bytes));
      this.packs.delete(language);
    }
    for (const k of await store.keys()) if (!wanted.has(k.url) && !wanted.has(new URL(k.url).pathname)) await store.delete(k);
    return all;
  }

  /** The sound of one clip; null when it is neither here nor within reach. */
  async sound(clip: ClipRef): Promise<Blob | null> {
    try {
      if (clip.own) {
        const kept = await (await this.o.store?.open(VOICE_STORE))?.match(clip.own);
        const res = kept ?? (await this.soon(clip.own));
        return res.ok ? await res.blob() : null;
      }
      const pack = await this.pack(clip.language);
      const at = pack.list.clips[clip.key];
      return at ? await pack.read(pack.soundAt + at[0], pack.soundAt + at[0] + at[1]) : null;
    } catch {
      return null;
    }
  }

  private pack(language: string): Promise<Pack> {
    let p = this.packs.get(language);
    if (!p) {
      p = this.open(language);
      this.packs.set(language, p);
      p.catch(() => this.packs.delete(language));
    }
    return p;
  }

  private async open(language: string): Promise<Pack> {
    const file = this.o.files[language];
    if (this.o.store) {
      const store = await this.o.store.open(VOICE_STORE);
      const kept = (file && (await store.match(keptName(file.path)))) || (await this.older(store, language));
      if (kept) {
        const blob = await kept.blob();
        const head = new DataView(await blob.slice(4, 8).arrayBuffer()).getUint32(0, true);
        return { ...readList(new Uint8Array(await blob.slice(0, 8 + head).arrayBuffer())), read: async (a, b) => blob.slice(a, b, MP3) };
      }
    }
    if (!file) throw new Error("no voice");
    const read = async (from: number, to: number) => {
      const res = await this.soon(appFileUrl(this.o.base, file.path), { headers: { Range: `bytes=${from}-${to - 1}` } });
      if (!res.ok) throw new Error("voice");
      const blob = await res.blob();
      // A server that does not know parts sends the whole file.
      return res.status === 206 ? blob.slice(0, blob.size, MP3) : blob.slice(from, to, MP3);
    };
    return { ...readList(new Uint8Array(await (await read(0, file.listBytes)).arrayBuffer())), read };
  }

  private async older(store: Cache, language: string): Promise<Response | undefined> {
    const k = (await store.keys()).find((r) => isVoiceOf(r.url, language));
    return k && store.match(k);
  }
}

const isVoiceOf = (url: string, language: string) => new URL(url).pathname.startsWith(keptName(`voice/${language}-`));

async function sha256(bytes: ArrayBuffer): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}
