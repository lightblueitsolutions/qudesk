import { describe, expect, it } from "vitest";
import { callKeys, numberKeys, playlist, takeCalls, VoiceQueue, type VoiceCall } from "./voice";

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
    const urls = playlist(call(1), { base: "https://x", languages: ["en", "ml"], repeat: 2, tenant: [{ language: "en", key: "counter/c2", path: "e/a.mp3" }] });
    expect(urls).toHaveLength(2 * (4 + 5));
    expect(urls[0]).toBe("https://x/storage/v1/object/public/voice/system/en/phrase/token_number.mp3");
    expect(urls[3]).toBe("https://x/storage/v1/object/public/voice/e/a.mp3");
    expect(urls[4]).toBe("https://x/storage/v1/object/public/voice/system/ml/phrase/token_number.mp3");
    expect(urls[7]).toBe("https://x/storage/v1/object/public/voice/system/ml/n/2.mp3");
    expect(urls[8]).toBe("https://x/storage/v1/object/public/voice/system/ml/phrase/please_go_to.mp3");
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
    const log: string[] = [];
    let playing = 0;
    let overlap = false;
    const q = new VoiceQueue(async (u) => {
      playing++;
      if (playing > 1) overlap = true;
      log.push(u);
      await new Promise((r) => setTimeout(r, 2));
      playing--;
    });
    const a = playlist(call(1), { base: "b", languages: ["en", "ml"], repeat: 1, tenant: [] });
    const b = playlist(call(2, { number: 24, counter_number: 3 }), { base: "b", languages: ["en", "ml"], repeat: 1, tenant: [] });
    void q.enqueue(a);
    await q.enqueue(b);
    expect(overlap).toBe(false);
    expect(log).toEqual([...a, ...b]);
    expect(log.findIndex((u) => u.includes("/ml/"))).toBeLessThan(log.findIndex((u) => u.includes("n/24")));
  });
  it("a missing clip is skipped and the queue goes on", async () => {
    const log: string[] = [];
    const q = new VoiceQueue(async (u) => { if (u === "x") throw new Error("404"); log.push(u); });
    await q.enqueue(["a", "x", "b"]);
    expect(log).toEqual(["a", "b"]);
    expect(q.busy).toBe(false);
  });
});
