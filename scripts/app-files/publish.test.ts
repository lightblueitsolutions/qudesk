import { describe, expect, it } from "vitest";
import { place } from "./publish";

const answers = (...list: (Response | Error)[]) => {
  const asked: RequestInit[] = [];
  return { asked, fetch: (async (_: string, init: RequestInit) => { asked.push(init); const a = list.shift()!; if (a instanceof Error) throw a; return a; }) as unknown as typeof fetch };
};
const o = (fetch: typeof globalThis.fetch) => { let t = 0; return { fetch, pass: async () => "p", now: () => t, wait: async (ms: number) => { t += ms; } }; };
const json = (b: object, status = 200) => new Response(JSON.stringify(b), { status });

describe("a place for a file of the app", () => {
  it("waits for a live app that does not know the request yet, and asks again with a new pass", async () => {
    const web = answers(new Response("", { status: 404 }), new Response("", { status: 307 }), new Error("no answer"), json({ there: false, url: "https://up" }));
    expect(await place("tv/qudesk-tv-3.apk", o(web.fetch))).toBe("https://up");
    expect(web.asked).toHaveLength(4);
    expect((web.asked[0]!.headers as Record<string, string>).Authorization).toBe("Bearer p");
  });
  it("adds nothing when the file is there", async () => {
    expect(await place("x", o(answers(json({ there: true })).fetch))).toBeNull();
  });
  it("stops at once when it is refused, and after 45 minutes when nothing answers", async () => {
    await expect(place("x", o(answers(json({}, 403)).fetch))).rejects.toThrow(/refused/);
    await expect(place("x", o((async () => new Response("", { status: 404 })) as unknown as typeof fetch))).rejects.toThrow(/no place/);
  });
});
