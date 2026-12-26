import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { VoiceFile } from "@/lib/app-files/files";
import { BuiltInVoice } from "./built-in-voice";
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
const text = async (b: Blob | null) => (b ? await b.text() : null);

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
    expect(await text(await again.sound({ language: "en", key: "n/2" }))).toBe("two");
    expect(await text(await again.sound({ language: "en", key: "counter/x", own }))).toBe("desk two");
    expect(await again.sound({ language: "en", key: "n/9" })).toBeNull();
  });

  it("goes on with the voice it has until the new one is here complete, then drops the old one", async () => {
    const { store, held } = fakeStore();
    const next = pack("en", { "n/1": "ONE" });
    const nextFile = fileOf("en", next);
    const web = fakeWeb({ [at(enFile)]: en, [at(nextFile)]: next.slice(0, next.length - 1) });
    await new BuiltInVoice({ base: "https://s.test", files: { en: enFile }, store, fetch: web.fetch }).keep(["en"], []);
    const files: Record<string, Uint8Array<ArrayBuffer>> = { [at(nextFile)]: next.slice(0, next.length - 1) };
    const web2 = fakeWeb(files);
    const tv = new BuiltInVoice({ base: "https://s.test", files: { en: nextFile }, store, fetch: web2.fetch });
    expect(await tv.keep(["en"], [])).toBe(false);
    expect(await text(await tv.sound({ language: "en", key: "n/1" }))).toBe("one");
    files[at(nextFile)] = next;
    expect(await tv.keep(["en"], [])).toBe(true);
    expect(await text(await tv.sound({ language: "en", key: "n/1" }))).toBe("ONE");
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
    expect(await text(await page.sound({ language: "en", key: "n/1" }))).toBe("one");
    expect(await text(await page.sound({ language: "en", key: "n/2" }))).toBe("two");
    expect(await page.sound({ language: "xx", key: "n/2" })).toBeNull();
  });

  it("tries again after a failure", async () => {
    const web = fakeWeb({ [at(enFile)]: en });
    web.up = false;
    const page = new BuiltInVoice({ base: "https://s.test", files: { en: enFile }, fetch: web.fetch });
    expect(await page.sound({ language: "en", key: "n/1" })).toBeNull();
    web.up = true;
    expect(await text(await page.sound({ language: "en", key: "n/1" }))).toBe("one");
  });
});
