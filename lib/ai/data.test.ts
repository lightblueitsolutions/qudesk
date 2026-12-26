import { describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/rpc", () => ({ rpc }));
const { allAiActivity, filtersFrom } = await import("./data");

describe("the export of AI Activity", () => {
  it("reads on until the last line, and takes each line once", async () => {
    const lines = Array.from({ length: 1203 }, (_, i) => ({ id: i }));
    rpc.mockImplementation(async (_: string, a: { p_limit: number; p_offset: number }) => ({ ok: true, data: lines.slice(Math.max(0, a.p_offset - 2), a.p_offset + a.p_limit) .slice(0, a.p_limit) }));
    const res = await allAiActivity({}, "UTC");
    expect(res.ok && res.data.length).toBe(1203);
  });
  it("asks for whole days on the clock of the location", async () => {
    rpc.mockReset().mockResolvedValue({ ok: true, data: [] });
    await allAiActivity(filtersFrom({ from: "2026-12-07", to: "2026-12-07" }), "Asia/Kolkata");
    expect(rpc.mock.calls[0]![1]).toMatchObject({ p_from: "2026-12-06T18:30:00.000Z", p_to: "2026-12-07T18:29:59.999999Z" });
  });
  it("leaves out a date that is none", () => {
    expect(filtersFrom({ from: "abc", to: "2026-13-40" })).toMatchObject({ from: undefined, to: undefined });
  });
});
