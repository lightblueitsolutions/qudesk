/** The one sender of staff email: a failed send is tried once more (standard §11.6), and each one that went is counted (P21). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const counted = vi.hoisted(() => ({ n: 0, fails: false }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  serverRpcSecret: () => "s",
  supabaseAnon: () => ({ rpc: (name: string) => ({ abortSignal: async () => { if (counted.fails) throw new Error("down"); if (name === "staff_email_sent") counted.n++; return { error: null }; } }) }),
}));
/** The count comes after the answer: whoever waits does not wait for it. */
const later: (() => Promise<unknown>)[] = [];
vi.mock("next/server", () => ({ after: (f: () => Promise<unknown>) => void later.push(f) }));
import { sendStaffEmail } from "./send";
const settle = async () => { for (const f of later.splice(0)) await f(); };

const answers: (Response | Error)[] = [];
const calls: { key: string | null }[] = [];
const yes = () => Response.json({ id: "m1" });
const no = (status: number, name = "x") => Response.json({ name }, { status });
const mail = { to: "a@office.example.test", subject: "s", text: "t" };

beforeEach(() => {
  Object.assign(counted, { n: 0, fails: false });
  answers.length = calls.length = later.length = 0;
  vi.stubEnv("RESEND_API_KEY", "not-a-key"); vi.stubEnv("EMAIL_FROM", "QuDesk <x@example.test>");
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    calls.push({ key: new Headers(init.headers).get("idempotency-key") });
    const a = answers.shift()!;
    if (a instanceof Error) throw a;
    return a;
  });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("sending a staff email", () => {
  it("counts one that went, and only once", async () => {
    answers.push(yes());
    expect(await sendStaffEmail(mail)).toEqual({ ok: true, id: "m1" });
    expect([calls.length, counted.n]).toEqual([1, 0]);
    await settle();
    expect([calls.length, counted.n]).toEqual([1, 1]);
  });

  it.each([["the email company is in trouble", no(503)], ["too many at once", no(429)], ["no answer", new Error("reset")]])("tries once more: %s", async (_, first) => {
    answers.push(first, yes());
    expect(await sendStaffEmail(mail)).toMatchObject({ ok: true });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.key, "the same key, so it can't arrive twice").toBe(calls[1]!.key);
    expect(calls[0]!.key).toBeTruthy();
  });

  it("gives up after the second try, and at once when it can never work", async () => {
    answers.push(new Error("reset"), new Error("reset"));
    expect(await sendStaffEmail(mail)).toEqual({ ok: false, status: 0, error: "no_answer" });
    answers.push(no(422, "validation_error"));
    expect(await sendStaffEmail(mail)).toMatchObject({ ok: false, status: 422 });
    await settle();
    expect([calls.length, counted.n]).toEqual([3, 0]);
  });

  it("a count that fails takes no email back", async () => {
    counted.fails = true;
    answers.push(yes());
    expect(await sendStaffEmail(mail)).toMatchObject({ ok: true });
    await expect(settle()).resolves.toBeUndefined();
  });

  it("is over by the moment the caller gives up, first try and second together", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", (_: string, init: RequestInit) => new Promise((_, no) => { calls.push({ key: null }); init.signal!.addEventListener("abort", () => no(new Error("late"))); }));
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; });
    const since = Date.now();
    const sent = sendStaffEmail(mail, 4000);
    await vi.runAllTimersAsync();
    expect(await sent).toMatchObject({ ok: false, error: "no_answer" });
    expect(Date.now() - since).toBeLessThanOrEqual(4000);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
});
