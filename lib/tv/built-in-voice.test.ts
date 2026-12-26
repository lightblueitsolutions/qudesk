import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { VoiceFile } from "@/lib/app-files/files";
import { BuiltInVoice } from "./built-in-voice";
import type { ClipRef } from "./voice";
import { readList, writePack } from "./voice-pack";

const pack = (language: string, say: Record<string, string>) =>
  writePack({ language, voice: "test", clips: Object.entries(say).map(([key, sound]) => ({ key, text: key, sound: new TextEncoder().encode(sound) })) });
const fileOf = (language: string, bytes: Uint8Array): VoiceFile => {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { path: `voice/${language}-${sha256.slice(0, 16)}.qdv`, sha256, bytes: bytes.length, listBytes: readList(bytes).soundAt };
};

/** The browser's own store, as far as the voice uses it. */
function fakeStore() {
  const held = new Map<string, ArrayBuffer>();
  const abs = (r: RequestInfo | URL) => new URL(typeof r === "object" && "url" in r ? r.url : String(r), "https://tv.test").href;
  const cache = {
    match: async (r: string) => (held.has(abs(r)) ? new Response(held.get(abs(r))) : undefined),
    put: async (r: string, res: Response) => void held.set(abs(r), await res.arrayBuffer()),
    delete: async (r: string) => held.delete(abs(r)),
    keys: async () => [...held.keys()].map((url) => new Request(url)),
  };
  return { held, store: { open: async () => cache as unknown as Cache } };
}
/** Files by address; `up` false is a TV without internet. */
function fakeWeb(files: Record<string, Uint8Array<ArrayBuffer>>, parts = true) {
  const web = { up: true, asked: [] as string[], fetch: (async (url: string, init?: RequestInit) => {
    web.asked.push(url);
    if (!web.up) throw new TypeError("no internet");
    const bytes = files[url];
    if (!bytes) return new Response("", { status: 404 });
    const range = /bytes=(\d+)-(\d+)/.exec(new Headers(init?.headers).get("range") ?? "");
    return range && parts ? new Response(bytes.slice(Number(range[1]), Number(range[2]) + 1), { status: 206 }) : new Response(bytes);
  }) as typeof fetch };
  return web;
}
const at = (f: VoiceFile) => `https://s.test/storage/v1/object/public/app-files/${f.path}`;
const heard = async (v: BuiltInVoice, clip: ClipRef) => (await (await v.sounds([clip]))[0]?.text()) ?? null;

const en = pack("en", { "n/1": "one", "n/2": "two" });
const enFile = fileOf("en", en);

describe("the built-in voice", () => {
  it("a TV that kept its voice speaks without internet, also after it was switched off and on", async () => {
    const { store } = fakeStore();
    const own = "https://s.test/storage/v1/object/public/voice/a/b.mp3";
    const web = fakeWeb({ [at(enFile)]: en, [own]: new TextEncoder().encode("desk two") });
    expect(await new BuiltInVoice({ base: "https://s.test", files: { en: enFile }, store, fetch: web.fetch }).keep(["en"], [own])).toBe(true);
    web.up = false;
    const again = new BuiltInVoice({ base: "https://s.test", files: { en: enFile }, store, fetch: web.fetch });
    expect(await heard(again, { language: "en", key: "n/2" })).toBe("two");
    expect(await heard(again, { language: "en", key: "counter/x", own })).toBe("desk two");
    expect(await heard(again, { language: "en", key: "n/9" })).toBeNull();
  });

  it("goes on with the voice it has until the new one is here complete, then drops the old one", async () => {
    const { store, held } = fakeStore();
    const next = pack("en", { "n/1": "ONE" });
    const nextFile = fileOf("en", next);
    const web = fakeWeb({ [at(enFile)]: en, [at(nextFile)]: next.slice(0, next.length - 1) });
    await new BuiltInVoice({ base: "https://s.test", files: { en: enFile }, store, fetch: web.fetch }).keep(["en"], []);
    const files: Record<string, Uint8Array<ArrayBuffer>> = { [at(nextFile)]: next.slice(0, next.length - 1) };
    const web2 = fakeWeb(files);
    let now = 0;
    const tv = new BuiltInVoice({ base: "https://s.test", files: { en: nextFile }, store, fetch: web2.fetch, now: () => now });
    expect(await tv.keep(["en"], [])).toBe(false);
    expect(await heard(tv, { language: "en", key: "n/1" })).toBe("one");
    files[at(nextFile)] = next;
    now = 60_000;
    expect(await tv.keep(["en"], [])).toBe(true);
    expect(await heard(tv, { language: "en", key: "n/1" })).toBe("ONE");
    expect([...held.keys()]).toEqual([`https://tv.test/kept-voice/${nextFile.path}`]);
  });

  it("fetches a kept voice only once, and drops a recording or language that is no longer used", async () => {
    const { store, held } = fakeStore();
    const ml = pack("ml", { "n/1": "onnu" });
    const mlFile = fileOf("ml", ml);
    const own = "https://s.test/own.mp3";
    const web = fakeWeb({ [at(enFile)]: en, [at(mlFile)]: ml, [own]: en });
    const tv = new BuiltInVoice({ base: "https://s.test", files: { en: enFile, ml: mlFile }, store, fetch: web.fetch });
    await tv.keep(["en", "ml"], [own]);
    await tv.keep(["en", "ml"], [own]);
    expect(web.asked).toHaveLength(3);
    await tv.keep(["en"], []);
    expect([...held.keys()]).toEqual([`https://tv.test/kept-voice/${enFile.path}`]);
  });

  it.each([true, false])("a settings page reads only the clips it plays (server knows parts: %s)", async (parts) => {
    const web = fakeWeb({ [at(enFile)]: en }, parts);
    const page = new BuiltInVoice({ base: "https://s.test", files: { en: enFile }, fetch: web.fetch });
    expect(await heard(page, { language: "en", key: "n/1" })).toBe("one");
    expect(await heard(page, { language: "en", key: "n/2" })).toBe("two");
    expect(await heard(page, { language: "xx", key: "n/2" })).toBeNull();
  });

  it("tries again after a failure", async () => {
    const web = fakeWeb({ [at(enFile)]: en });
    web.up = false;
    const page = new BuiltInVoice({ base: "https://s.test", files: { en: enFile }, fetch: web.fetch });
    expect(await heard(page, { language: "en", key: "n/1" })).toBeNull();
    web.up = true;
    expect(await heard(page, { language: "en", key: "n/1" })).toBe("one");
  });

  it("a TV without room, or a broken file, fetches it again after longer and longer rests, and speaks meanwhile", async () => {
    for (const fault of ["no room", "broken"]) {
      const { store } = fakeStore();
      const cache = await store.open();
      if (fault === "no room") cache.put = async () => { throw new DOMException("full", "QuotaExceededError"); };
      let now = 0;
      const web = fakeWeb({ [at(enFile)]: en });
      const tv = new BuiltInVoice({ base: "https://s.test", files: { en: fault === "broken" ? { ...enFile, sha256: "0" } : enFile }, store, fetch: web.fetch, now: () => now });
      const day = 24 * 60;
      for (let minute = 0; minute < 3 * day; minute++) { now = minute * 60_000; expect(await tv.keep(["en"], [])).toBe(false); }
      expect(web.asked).toHaveLength(6); // at once, after 1 minute, 10 minutes and 1 hour, then once a day
      expect(await heard(tv, { language: "en", key: "n/2" })).toBe("two");
    }
  });

  it("speaks from the internet when the browser's store does not work", async () => {
    const own = "https://s.test/own.mp3";
    const web = fakeWeb({ [at(enFile)]: en, [own]: new TextEncoder().encode("desk two") });
    for (const store of [{ open: async () => { throw new Error("damaged"); } }, { open: async () => ({ match: async () => { throw new Error("damaged"); } }) as unknown as Cache }]) {
      const tv = new BuiltInVoice({ base: "https://s.test", files: { en: enFile }, store, fetch: web.fetch });
      expect(await tv.keep(["en"], [own])).toBe(false);
      expect(await heard(tv, { language: "en", key: "n/1" })).toBe("one");
      expect(await heard(tv, { language: "en", key: "counter/x", own })).toBe("desk two");
    }
  });

  it("a wish that changes during a download is followed, and nothing it needs is dropped or fetched twice", async () => {
    const { store, held } = fakeStore();
    const ml = pack("ml", { "n/1": "onnu" });
    const mlFile = fileOf("ml", ml);
    const web = fakeWeb({ [at(enFile)]: en, [at(mlFile)]: ml });
    const tv = new BuiltInVoice({ base: "https://s.test", files: { en: enFile, ml: mlFile }, store, fetch: web.fetch });
    expect(await Promise.all([tv.keep(["en"], []), tv.keep(["en", "ml"], [])])).toEqual([true, true]);
    expect([...held.keys()].sort()).toEqual([enFile, mlFile].map((f) => `https://tv.test/kept-voice/${f.path}`).sort());
    expect(web.asked).toHaveLength(2);
  });

  it("a recording that never answers holds back neither the built-in voice nor the calls", async () => {
    const { store } = fakeStore();
    const web = fakeWeb({ [at(enFile)]: en });
    const hangs = ((url: string, init?: RequestInit) => (url.endsWith("own.mp3")
      ? new Promise((_, no) => init?.signal?.addEventListener("abort", () => no(new Error("stopped")))) : web.fetch(url, init))) as typeof fetch;
    const tv = new BuiltInVoice({ base: "https://s.test", files: { en: enFile }, store, fetch: hangs, fileMs: 20, soonMs: 20 });
    expect(await tv.keep(["en"], ["https://s.test/own.mp3"])).toBe(false);
    web.up = false;
    const call: ClipRef[] = [{ language: "en", key: "n/1" }, { language: "en", key: "counter/x", own: "https://s.test/own.mp3" }, { language: "en", key: "n/2" }];
    expect(await Promise.all((await tv.sounds(call)).map((b) => b?.text() ?? null))).toEqual(["one", null, "two"]);
  });

  it.each([
    ["breaks off", (kept: ArrayBuffer) => new Response(kept.slice(0, kept.byteLength - 2))],
    ["has a hole", (kept: ArrayBuffer) => new Response(new Uint8Array(kept).fill(0, kept.byteLength - 3))],
    ["breaks off in its list", (kept: ArrayBuffer) => new Response(kept.slice(0, 12))],
    ["can't be read", () => ({ blob: async () => { throw new Error("damaged"); }, arrayBuffer: async () => { throw new Error("damaged"); } }) as unknown as Response],
  ])("a kept voice that %s after a power cut is spoken from the internet and fetched again", async (how, damaged) => {
    const { store, held } = fakeStore();
    const web = fakeWeb({ [at(enFile)]: en });
    const make = () => new BuiltInVoice({ base: "https://s.test", files: { en: enFile }, store, fetch: web.fetch });
    await make().keep(["en"], []);
    const cache = await store.open();
    const { match } = cache;
    const kept = [...held.values()][0]!;
    cache.match = async () => damaged(kept);
    const tv = make();
    // A hole shows only when the whole file is looked at, which keep() does right after the start.
    if (how !== "has a hole") expect(await heard(tv, { language: "en", key: "n/2" })).toBe("two");
    const { put } = cache;
    cache.put = async (...a) => { cache.match = match; await put(...a); };
    expect(await tv.keep(["en"], [])).toBe(true);
    web.up = false;
    expect(await heard(tv, { language: "en", key: "n/2" })).toBe("two");
  });

  it("a kept voice that the browser threw away is fetched again without a restart", async () => {
    const { store, held } = fakeStore();
    const web = fakeWeb({ [at(enFile)]: en });
    const tv = new BuiltInVoice({ base: "https://s.test", files: { en: enFile }, store, fetch: web.fetch });
    await tv.keep(["en"], []);
    held.clear();
    expect(await tv.keep(["en"], [])).toBe(true);
    expect(held.size).toBe(1);
  });

  it("a store that hangs or is slow silences nothing, with internet or without", async () => {
    const { store } = fakeStore();
    const web = fakeWeb({ [at(enFile)]: en });
    const open = (wait: number) => () => new Promise<Cache>((done) => { if (wait) setTimeout(() => void store.open().then(done), wait); });
    const tv = (wait: number) => new BuiltInVoice({ base: "https://s.test", files: { en: enFile }, store: { open: open(wait) }, fetch: web.fetch, storeMs: 10, soonMs: 500 });
    const hangs = tv(0);
    expect(await heard(hangs, { language: "en", key: "n/1" })).toBe("one");
    expect(await heard(hangs, { language: "en", key: "n/2" })).toBe("two");
    await new BuiltInVoice({ base: "https://s.test", files: { en: enFile }, store, fetch: web.fetch }).keep(["en"], []);
    web.up = false;
    expect(await heard(tv(40), { language: "en", key: "n/1" })).toBe("one");
  });

  it("a store that was slow at the first call does not tie the TV to the internet", async () => {
    const { store } = fakeStore();
    const web = fakeWeb({ [at(enFile)]: en });
    const make = (s: Pick<CacheStorage, "open">) => new BuiltInVoice({ base: "https://s.test", files: { en: enFile }, store: s, fetch: web.fetch, storeMs: 10 });
    await make(store).keep(["en"], []);
    let wait = 60;
    const tv = make({ open: async () => { await new Promise((done) => setTimeout(done, wait)); return store.open(); } });
    expect(await heard(tv, { language: "en", key: "n/1" })).toBe("one");
    expect(web.asked.length).toBeGreaterThan(1);
    wait = 0;
    expect(await tv.keep(["en"], [])).toBe(true);
    web.up = false;
    expect(await heard(tv, { language: "en", key: "n/2" })).toBe("two");
  });

  it("a kept voice that can't be read for a moment is not thrown away", async () => {
    const { store, held } = fakeStore();
    const web = fakeWeb({ [at(enFile)]: en });
    const make = () => new BuiltInVoice({ base: "https://s.test", files: { en: enFile }, store, fetch: web.fetch });
    await make().keep(["en"], []);
    web.up = false;
    const cache = await store.open();
    const { match } = cache;
    cache.match = async () => ({ arrayBuffer: async () => { throw new RangeError("no memory"); } }) as unknown as Response;
    const tv = make();
    expect(await tv.keep(["en"], [])).toBe(false);
    cache.match = match;
    expect(held.size).toBe(1);
    expect(await heard(tv, { language: "en", key: "n/2" })).toBe("two");
  });

  it("a line that breaks off again and again is tried every hour for some hours, then once a day", async () => {
    const { store } = fakeStore();
    let now = 0;
    let asked = 0;
    const breaks = (async () => {
      asked++;
      return new Response(new ReadableStream({ start(c) { c.enqueue(en.slice(0, 5)); c.error(new TypeError("line down")); } }));
    }) as typeof fetch;
    const tv = new BuiltInVoice({ base: "https://s.test", files: { en: enFile }, store, fetch: breaks, now: () => now });
    for (let minute = 0; minute < 3 * 24 * 60; minute++) { now = minute * 60_000; expect(await tv.keep(["en"], [])).toBe(false); }
    expect(asked).toBe(1 + 8 + 2); // at once, after 1 minute, 10 minutes and six times an hour, then once a day
  });
});
