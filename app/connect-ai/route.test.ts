/** The address an AI app calls (v8.1 §22.1, §22.7, D-0423): when it says 401, 500 or "try again", and that no line means no answer. */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Answer = { data: unknown; error: { code?: string; message?: string } | null };
const given: { user: { data: { user: { id: string } | null }; error: { status?: number } | null }; rpc: Record<string, Answer> } = { user: { data: { user: null }, error: null }, rpc: {} };
const calls: string[] = [];
const reported: string[] = [];

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  supabaseAnon: () => ({ auth: { getUser: async () => given.user } }),
  supabaseAs: () => ({ rpc: async (fn: string) => { calls.push(fn); return given.rpc[fn] ?? { data: null, error: null }; } }),
}));
vi.mock("@sentry/nextjs", () => ({ captureMessage: (m: string) => { reported.push(m); } }));
vi.mock("next/server", async (load) => ({ ...(await load<typeof import("next/server")>()), after: (fn: () => unknown) => fn() }));
vi.spyOn(console, "error").mockImplementation(() => undefined);
const { POST } = await import("./route");

const USER = "11111111-1111-4111-8111-111111111111";
const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const tokenOf = (claims: object) => `${part({ alg: "none" })}.${part(claims)}.${"s".repeat(20)}`;
const GOOD = tokenOf({ sub: USER, client_id: "22222222-2222-4222-8222-222222222222", session_id: "33333333-3333-4333-8333-333333333333" });
const qd = (code: string): Answer => ({ data: null, error: { code: "P0001", message: `QD:${code}` } });

async function ask(o: { token?: string; method?: string; params?: object; origin?: string; batch?: number } = {}) {
  const m = { jsonrpc: "2.0", id: 1, method: o.method ?? "tools/call", params: o.params ?? (o.method ? undefined : { name: "my_access", arguments: {} }) };
  const token = o.token ?? GOOD;
  const res = await POST(new NextRequest("https://qudesk.example/connect-ai", {
    method: "POST", body: JSON.stringify(o.batch ? Array.from({ length: o.batch }, (_, i) => ({ ...m, id: i + 1 })) : m),
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...(o.origin ? { origin: o.origin } : {}) },
  }));
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, body: text ? JSON.parse(text) as { result?: { isError?: boolean; tools?: unknown[]; content: { text: string }[] } } : null };
}

beforeEach(() => {
  calls.length = 0;
  reported.length = 0;
  given.user = { data: { user: { id: USER } }, error: null };
  given.rpc = { app_shell_context: { data: { kind: "tenant", locations: [], user: {}, labels: {} }, error: null }, my_ai_state: { data: { user_name: "Made up" }, error: null } };
});

describe("who gets in", () => {
  it("no pass, a pass of the browser, or somebody else's: 401, and where to sign in", async () => {
    for (const token of ["", tokenOf({ sub: USER, session_id: "33333333-3333-4333-8333-333333333333" }), tokenOf({ sub: "other", client_id: "x", session_id: "33333333-3333-4333-8333-333333333333" })]) {
      const r = await ask({ token });
      expect(r.status).toBe(401);
      expect(r.headers.get("www-authenticate")).toContain("/.well-known/oauth-protected-resource/connect-ai");
      expect(calls).not.toContain("ai_tool_begin");
    }
  });

  it("access that has ended: 401 on the very next request, with a line, before anything is read", async () => {
    for (const code of ["ai_access_ended", "not_signed_in", "session_ended"]) {
      calls.length = 0;
      given.rpc.ai_tool_begin = qd(code);
      expect((await ask()).status).toBe(401);
      expect(calls).toEqual(["ai_tool_begin", "ai_refused"]);
    }
  });

  it("trouble of QuDesk itself is never a sign-out", async () => {
    given.user = { data: { user: null }, error: { status: 503 } };
    expect((await ask()).status).toBe(500);
    given.user = { data: { user: { id: USER } }, error: null };
    given.rpc.ai_tool_begin = { data: null, error: { code: "57014", message: "canceling statement" } };
    const r = await ask();
    expect(r.status).toBe(500);
    expect(r.text).not.toContain("canceling");
    expect(reported).toEqual(["connect-ai: sign-in service: 503", "connect-ai: ai_tool_begin: 57014"]);
  });

  it("a page that is not https may not call it", async () => {
    expect((await ask({ origin: "http://somewhere.example" })).status).toBe(403);
    expect((await ask({ origin: "https://somewhere.example", method: "tools/list" })).status).toBe(200);
  });
});

describe("the limits", () => {
  it("one request counts once, and each further message of a batch counts too", async () => {
    await ask({ method: "tools/list" });
    expect(calls.filter((c) => c === "ai_tool_begin")).toHaveLength(1);
    calls.length = 0;
    await ask({ method: "tools/list", batch: 3 });
    expect(calls.filter((c) => c === "ai_tool_begin")).toHaveLength(3);
  });

  it("one too many: it is told to wait, a line stays, and nothing else is looked up", async () => {
    given.rpc.ai_tool_begin = qd("ai_rate_limited");
    const r = await ask();
    expect(r.status).toBe(200);
    expect(r.body?.result?.isError).toBe(true);
    expect(calls).toEqual(["ai_tool_begin", "ai_refused"]);
  });
});

describe("a fault of QuDesk", () => {
  it("in the middle of a batch keeps the answers that are already there", async () => {
    let n = 0;
    Object.defineProperty(given.rpc, "ai_tool_begin", { get: () => (++n === 2 ? { data: null, error: { code: "57014", message: "canceling statement" } } : { data: null, error: null }) });
    const r = await ask({ batch: 3 });
    expect(r.status).toBe(200);
    const answers = r.body as unknown as { id: number; result: { isError?: boolean } }[];
    expect(answers.map((a) => [a.id, a.result.isError ?? false])).toEqual([[1, false], [2, true], [3, false]]);
    expect(reported).toEqual(["connect-ai: ai_tool_begin: 57014"]);
  });

  it("inside a tool is reported by the name of the function and its code", async () => {
    given.rpc.my_ai_state = { data: null, error: { code: "57014", message: "canceling Made up" } };
    expect((await ask()).body?.result?.isError).toBe(true);
    expect(reported).toEqual(["connect-ai: tool my_access: my_ai_state 57014"]);
  });
});

describe("no line, no answer", () => {
  it("what was read stays here when AI Activity can't be written", async () => {
    const fine = await ask();
    expect(fine.body?.result?.isError).toBeFalsy();
    expect(calls).toContain("ai_tool_log");
    given.rpc.ai_tool_log = { data: null, error: { code: "57014", message: "canceling statement" } };
    const r = await ask();
    expect(fine.text).toContain("Made up");
    expect(r.text).not.toContain("Made up");
    expect(r.body?.result).toMatchObject({ isError: true, content: [{ text: "QuDesk could not answer that just now. Try again." }] });
    expect(reported).toEqual(["connect-ai: ai_tool_log: 57014"]);
  });
});
