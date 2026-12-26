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
  it("takes a branch once when one was added while it read", async () => {
    rpc.mockResolvedValueOnce({ ok: true, data: { period: "today", locations: ids.slice(0, 50), total: 60, next: 50 } });
    rpc.mockResolvedValueOnce({ ok: true, data: { period: "today", locations: ids.slice(49, 60), total: 61, next: null } });
    const r = await centralDashboard("today");
    expect(r.ok && r.data.locations).toEqual(ids.slice(0, 60));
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
