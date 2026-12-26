import { describe, expect, it } from "vitest";
import { callKeys, numberKeys, playlist, takeCalls, VoiceQueue, type ClipRef, type VoiceCall } from "./voice";

const call = (seq: number, over: Partial<VoiceCall> = {}): VoiceCall =>
  ({ seq, number: 23, letter: null, counter_id: "c2", counter_number: 2, recall: 0, ...over });

describe("clip keys", () => {
  it("token number 23, please go to Desk 2 (own clip), else counter plus number", () => {
    expect(callKeys(call(1), true)).toEqual(["phrase/token_number", "n/23", "phrase/please_go_to", "counter/c2"]);
    expect(callKeys(call(1), false)).toEqual(["phrase/token_number", "n/23", "phrase/please_go_to", "phrase/counter", "n/2"]);
  });
  it("series letters, recalls and numbers above 999", () => {
    expect(callKeys(call(1, { letter: "d", recall: 2 }), true)).toEqual(["phrase/recall", "phrase/token_number", "letter/d", "n/23", "phrase/please_go_to", "counter/c2"]);
    expect(numberKeys(1023)).toEqual(["n/1", "n/0", "n/2", "n/3"]);
  });
  it("plays English then Malayalam, repeated per the display", () => {
    const clips = playlist(call(1), { base: "https://x", languages: ["en", "ml"], repeat: 2, tenant: [{ language: "en", key: "counter/c2", path: "e/a.mp3" }] });
    expect(clips).toHaveLength(2 * (4 + 5));
    expect(clips[0]).toEqual({ language: "en", key: "phrase/token_number" });
    expect(clips[3]).toEqual({ language: "en", key: "counter/c2", own: "https://x/storage/v1/object/public/voice/e/a.mp3" });
    expect(clips[4]).toEqual({ language: "ml", key: "phrase/token_number" });
    expect(clips[7]).toEqual({ language: "ml", key: "n/2" });
    expect(clips[8]).toEqual({ language: "ml", key: "phrase/please_go_to" });
  });
  it("reads the number, not the printed text: a token printed as 007 is spoken as seven", () => {
    expect(callKeys({ ...call(1, { number: 7 }), ...{ token: "007" } }, true)).toContain("n/7");
  });
});

describe("no replay", () => {
  it("first read and any read after a gap set the cursor without playing", () => {
    const feed = { cursor: 9, calls: [call(8), call(9)] };
    expect(takeCalls(null, false, feed)).toEqual({ cursor: 9, play: [] });
    expect(takeCalls(5, true, feed)).toEqual({ cursor: 9, play: [] });
  });
  it("plays each new call once, in order", () => {
    const r = takeCalls(7, false, { cursor: 9, calls: [call(9), call(8), call(6)] });
    expect(r.play.map((c) => c.seq)).toEqual([8, 9]);
    expect(takeCalls(r.cursor, false, { cursor: 9, calls: [call(8), call(9)] }).play).toEqual([]);
  });
});

describe("queued playback", () => {
  it("two calls arriving together never overlap", async () => {
    const log: ClipRef[] = [];
    let playing = 0;
    let overlap = false;
    const q = new VoiceQueue<ClipRef>(async (clips) => clips, async (c) => {
      playing++;
      if (playing > 1) overlap = true;
      log.push(c);
      await new Promise((r) => setTimeout(r, 2));
      playing--;
    });
    const a = playlist(call(1), { base: "b", languages: ["en", "ml"], repeat: 1, tenant: [] });
    const b = playlist(call(2, { number: 24, counter_number: 3 }), { base: "b", languages: ["en", "ml"], repeat: 1, tenant: [] });
    void q.enqueue(a);
    await q.enqueue(b);
    expect(overlap).toBe(false);
    expect(log).toEqual([...a, ...b]);
    expect(log.findIndex((c) => c.language === "ml")).toBeLessThan(log.findIndex((c) => c.key === "n/24"));
  });
  it("a missing clip is skipped and the queue goes on", async () => {
    const log: string[] = [];
    const q = new VoiceQueue<string>(async (clips) => clips.map((c) => (c.key === "gone" ? null : c.key)), async (key) => { if (key === "x") throw new Error("404"); log.push(key); });
    await q.enqueue(["a", "x", "gone", "b"].map((key) => ({ language: "en", key })));
    expect(log).toEqual(["a", "b"]);
    expect(q.busy).toBe(false);
  });
});
