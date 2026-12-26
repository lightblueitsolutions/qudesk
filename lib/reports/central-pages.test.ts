import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/rpc", () => ({ rpc: (...a: unknown[]) => rpc(...a) }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: vi.fn() }));
import { centralDashboard } from "./data";

const ids = Array.from({ length: 125 }, (_, i) => ({ location_id: `b${i}` }));
const answer = (_: string, a: { p_offset: number }) => Promise.resolve({
  ok: true, data: { period: "today", locations: ids.slice(a.p_offset, a.p_offset + 50), total: ids.length, next: a.p_offset + 50 < ids.length ? a.p_offset + 50 : null } });

/** A database that is slow stops a page early and says where to go on. */
const slow = (sizes: number[], n: number) => { let i = 0; return (_: string, a: { p_offset: number }) => {
  const next = a.p_offset + (sizes[i++] ?? 50);
  return Promise.resolve({ ok: true, data: { period: "today", locations: ids.slice(0, n).slice(a.p_offset, next), total: n, next: next < n ? next : null } });
}; };

describe("central dashboard", () => {
  beforeEach(() => { rpc.mockReset(); });
  it("reads on until it has every branch", async () => {
    rpc.mockImplementation(answer);
    const r = await centralDashboard("today");
    expect(r.ok && r.data.locations).toEqual(ids);
    expect(rpc).toHaveBeenCalledTimes(3);
  });
  it.each([[[10, 50], 60], [[50, 20, 50, 50], 125], [[2, 3], 5], [[6, 6, 5, 2, 1], 20]])("has every branch once when pages of %j come for %i branches", async (sizes, n) => {
    rpc.mockImplementation(slow(sizes, n));
    const r = await centralDashboard("4w");
    expect(r.ok && r.data.locations).toEqual(ids.slice(0, n));
  });
  it.each([["added", ids.slice(0, 60), ids.slice(1, 60)], ["removed", ids.slice(0, 60).filter((x) => x.location_id !== "b3"), ids.slice(0, 60)]])(
    "begins again when a branch was %s while it read", async (_, now, before) => {
      let n = 0;
      rpc.mockImplementation((__: string, a: { p_offset: number }) => {
        const list = n++ ? now : before;
        return Promise.resolve({ ok: true, data: { period: "today", locations: list.slice(a.p_offset, a.p_offset + 50), total: list.length, next: a.p_offset + 50 < list.length ? a.p_offset + 50 : null } });
      });
      const r = await centralDashboard("today");
      expect(r.ok && r.data.locations).toEqual(now);
    });
  it("says that the database is too slow rather than keep the page waiting for minutes", async () => {
    vi.useFakeTimers();
    try {
      rpc.mockImplementation((_: string, a: { p_offset: number }) => { vi.advanceTimersByTime(3000); return Promise.resolve({ ok: true, data: { period: "4w", locations: [ids[a.p_offset]], total: 60, next: a.p_offset + 1 } }); });
      expect(await centralDashboard("4w")).toEqual({ ok: false, code: "unreachable" });
      expect(rpc.mock.calls.length).toBeLessThan(12);
    } finally { vi.useRealTimers(); }
  });
  it("shows an error rather than going round for ever", async () => {
    rpc.mockResolvedValue({ ok: true, data: { period: "today", locations: [], total: 60, next: 0 } });
    expect(await centralDashboard("today")).toMatchObject({ ok: false });
  });
  it("shows an error rather than a part of the branches", async () => {
    rpc.mockImplementation((f: string, a: { p_offset: number }) => (a.p_offset === 100 ? Promise.resolve({ ok: false, code: "unreachable" }) : answer(f, a)));
    expect(await centralDashboard("today")).toMatchObject({ ok: false, code: "unreachable" });
  });
});
