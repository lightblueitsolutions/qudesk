import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/rpc", () => ({ rpc: (...a: unknown[]) => rpc(...a) }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: vi.fn() }));
import { centralDashboard } from "./data";

const ids = Array.from({ length: 125 }, (_, i) => ({ location_id: `b${i}` }));
const answer = (_: string, a: { p_offset: number }) => Promise.resolve({
  ok: true, data: { period: "today", locations: ids.slice(a.p_offset, a.p_offset + 50), total: ids.length, next: a.p_offset + 50 < ids.length ? a.p_offset + 50 : null } });

describe("central dashboard", () => {
  beforeEach(() => { rpc.mockReset(); });
  it("reads on until it has every branch", async () => {
    rpc.mockImplementation(answer);
    const r = await centralDashboard("today");
    expect(r.ok && r.data.locations).toEqual(ids);
    expect(rpc).toHaveBeenCalledTimes(3);
  });
  it("shows an error rather than a part of the branches", async () => {
    rpc.mockImplementation((f: string, a: { p_offset: number }) => (a.p_offset === 100 ? Promise.resolve({ ok: false, code: "unreachable" }) : answer(f, a)));
    expect(await centralDashboard("today")).toMatchObject({ ok: false, code: "unreachable" });
  });
});
