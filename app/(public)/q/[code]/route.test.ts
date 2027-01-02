/** What a visitor sees after scanning a printed code (03 §13, D-0312). The database is stood in for. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ answer: { data: null, error: null, status: 200 } as { data: unknown; error: unknown; status: number } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/booking-link/server", () => ({ clientIp: async () => "203.0.113.9" }));
vi.mock("@/lib/supabase/server", () => ({ serverRpcSecret: () => "s", supabaseAnon: () => ({ rpc: async () => db.answer }) }));
import { GET } from "./route";

const scan = () => GET(new Request("http://localhost/q/ABC"), { params: Promise.resolve({ code: "ABC" }) });

describe("a scanned code", () => {
  beforeEach(() => { db.answer = { data: null, error: null, status: 200 }; });

  it("opens the page it stands for", async () => {
    db.answer.data = "https://example.invalid/review";
    const r = await scan();
    expect([r.status, r.headers.get("location")]).toEqual([302, "https://example.invalid/review"]);
  });
  it("that is wrong or too old shows a readable page, not a bare word", async () => {
    const r = await scan();
    expect(r.status).toBe(404);
    expect(r.headers.get("content-type")).toMatch(/^text\/html/);
    const html = await r.text();
    expect(html).toContain("This code does not work any more");
    expect(html).toContain('name="viewport"');
    expect(html).not.toContain("http-equiv");
  });
  it("while the database cannot be reached is not called wrong: the page tries again", async () => {
    db.answer = { data: null, error: { message: "fetch failed" }, status: 0 };
    const r = await scan();
    expect(r.status).toBe(503);
    expect(await r.text()).toContain('http-equiv="refresh"');
  });
});
