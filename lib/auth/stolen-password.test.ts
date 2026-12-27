/** v8.1 §1.1, D-0483: a password that is on the public list of stolen ones is not accepted, and the password never leaves. */
import { createHash } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { isStolen } from "./stolen-password";

const sha = (p: string) => createHash("sha1").update(p).digest("hex").toUpperCase();
const list = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
beforeEach(() => { list.mockReset(); vi.stubGlobal("fetch", list); vi.spyOn(console, "error").mockReturnValue(); });

describe("the list of stolen passwords", () => {
  it("knows a password that is on it", async () => {
    list.mockResolvedValue(new Response(`0018A45C4D1DEF81644B54AB7F969B88D65:3\r\n${sha("Welcome123").slice(5)}:91\r\n`));
    expect(await isStolen("Welcome123")).toBe(true);
    expect(await isStolen("quiet-river-42")).toBe(false);
  });

  it("gets the first five characters of a one-way print, and nothing else of the password", async () => {
    list.mockResolvedValue(new Response(""));
    await isStolen("Welcome123");
    const [url, init] = list.mock.calls[0]!;
    expect(url).toBe(`https://api.pwnedpasswords.com/range/${sha("Welcome123").slice(0, 5)}`);
    expect(JSON.stringify([url, init])).not.toMatch(new RegExp(`Welcome|${sha("Welcome123").slice(5, 12)}`, "i"));
    expect(init.body).toBeUndefined();
  });

  it("does not count the made-up lines that hide the length of the answer", async () => {
    list.mockResolvedValue(new Response(`${sha("Welcome123").slice(5)}:0`));
    expect(await isStolen("Welcome123")).toBe(false);
    expect(new Headers(list.mock.calls[0]![1].headers).get("add-padding")).toBe("true");
  });

  it("never stops someone when the list is out of reach, and leaves a line in the log without the password", async () => {
    for (const fault of [() => Promise.reject(new Error("offline")), async () => new Response("busy", { status: 503 })]) {
      list.mockImplementationOnce(fault);
      expect(await isStolen("Welcome123")).toBe(false);
    }
    expect(console.error).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("Welcome");
    expect(list.mock.calls[0]![1].signal, "it waits a short time only").toBeInstanceOf(AbortSignal);
  });
});

describe("every place that takes a new password", () => {
  it("asks the list before it scrambles the password", () => {
    const missing = globSync(["lib/**/*.ts", "app/**/*.{ts,tsx}"]).filter((f) => !f.endsWith(".test.ts") && f !== "lib/auth/hash-password.ts").flatMap((f) => {
      const text = readFileSync(f, "utf8").replace("hashPassword(newToken())", ""); // nobody's password: the console's stand-in for an unknown address
      const [asked, made] = [/(?:isStolen|deps\.stolen)\(/g, /hashPassword\(/g].map((r) => (text.match(r) ?? []).length) as [number, number];
      return made > asked ? [`${f}: ${made} made, ${asked} asked`] : [];
    });
    expect(missing).toEqual([]);
  });
});
