import { describe, expect, it } from "vitest";
import {
  benchmarks, centralInsights, centralTotals, median, parseCentralPeriod, toneVs, workspaceMatrix, type CentralData, type CentralLocation,
} from "./central";

function loc(id: string, over: Partial<CentralLocation> = {}): CentralLocation {
  return {
    location_id: id, from: "2026-12-12", to: "2026-12-12",
    visits: 100, visits_prev: 100, served: 90, served_prev: 90, waits: 80,
    wait_median_min: 12, wait_mean_min: 14, wait_p90_min: 25, wait_median_prev_min: 12,
    service_median_min: 9, service_mean_min: 10, capture_pct: 30, capture_pct_prev: 30,
    walked_out: 2, walked_out_prev: 2, flags: 2, flags_prev: 2, flag_kinds: {}, top_flag: null,
    prompts: 0, overrun_prompts: 0, onward: 27, onward_prev: 27, forecast_hours: 0, forecast_error: null, forecast_actual: null, waiting_now: 3, tvs: 1, tvs_online: 1,
    daily: [], workspaces: [], ...over,
  };
}
const data = (locations: CentralLocation[], period: CentralData["period"] = "7d"): CentralData => ({ period, days: 7, now: "", locations });
const names = { a: "Central Service Centre", b: "North Service Centre", c: "East Service Centre" };

describe("central dashboard derivations", () => {
  it("parses the period, defaulting to today", () => {
    expect(parseCentralPeriod(undefined)).toBe("today");
    expect(parseCentralPeriod("4w")).toBe("4w");
    expect(parseCentralPeriod("3m")).toBe("today");
  });

  it("takes the median, averaging the middle pair", () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([10, 20, 12, 14])).toBe(13);
  });

  it("benchmarks only locations with enough data", () => {
    const b = benchmarks([loc("a", { wait_median_min: 10 }), loc("b", { wait_median_min: 20 }), loc("c", { wait_median_min: 90, waits: 3 })]);
    expect(b.wait).toBe(15);
  });

  it("colours against the benchmark, 25% band", () => {
    expect(toneVs(15, 15)).toBe("ok");
    expect(toneVs(18, 15)).toBe("warn");
    expect(toneVs(19, 15)).toBe("bad");
    expect(toneVs(28, 30, true)).toBe("warn");
    expect(toneVs(20, 30, true)).toBe("bad");
    expect(toneVs(null, 30)).toBeNull();
  });

  it("flags a location whose wait is far over the organisation median, and names the best", () => {
    const out = centralInsights(data([loc("a", { wait_median_min: 10 }), loc("b", { wait_median_min: 12 }), loc("c", { wait_median_min: 24, wait_mean_min: 27 })]), names);
    const wait = out.find((i) => i.id === "wait:c")!;
    expect(wait.tone).toBe("bad");
    expect(wait.values).toMatchObject({ wait: 24, mean: 27, org: 12, over: 100 });
    expect(out.find((i) => i.id === "best:a")?.tone).toBe("ok");
    expect(out[0]!.tone).toBe("bad");
  });

  it("stays quiet on small samples and a single location", () => {
    expect(centralInsights(data([loc("a", { wait_median_min: 10 }), loc("b", { wait_median_min: 60, waits: 4 })]), names)
      .some((i) => i.id === "wait:b")).toBe(false);
    expect(centralInsights(data([loc("a", { wait_median_min: 60 })]), names).some((i) => i.id.startsWith("wait:"))).toBe(false);
  });

  it("finds walk-outs, low capture, discipline and falling visits", () => {
    const out = centralInsights(data([
      loc("a"), loc("b"),
      loc("c", { walked_out: 12, capture_pct: 18, flags: 9, top_flag: { user: "Arjun", n: 6, kind: "no_mobile" }, visits: 100, visits_prev: 140 }),
    ]), names);
    const ids = out.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(["walked:c", "capture:c", "flags:c", "visits:c"]));
    expect(out.find((i) => i.id === "flags:c")!.values).toMatchObject({ user: "Arjun", top_n: 6 });
  });

  it("warns on a wait that rose against the previous period and on offline displays today", () => {
    const out = centralInsights(data([loc("a", { wait_median_min: 16, wait_median_prev_min: 11, tvs: 2, tvs_online: 1 })], "today"), names);
    expect(out.map((i) => i.id)).toEqual(expect.arrayContaining(["wait-trend:a", "tv:a"]));
    expect(out.some((i) => i.id === "visits:a")).toBe(false);
  });

  it("matches counters by name across locations and measures the gap", () => {
    const m = workspaceMatrix([
      loc("a", { workspaces: [{ counter_id: "1", name: "Desk 2", type: "service", n: 20, median_min: 8, mean_min: 9 },
        { counter_id: "2", name: "Reception", type: "front_desk", n: 20, median_min: 2, mean_min: 2 }] }),
      loc("b", { workspaces: [{ counter_id: "3", name: " desk  2", type: "service", n: 20, median_min: 21, mean_min: 22 }] }),
    ]);
    expect(m.map((r) => r.name)).toEqual(["Reception", "Desk 2"]);
    expect(m[1]!.gap).toBe(13);
    expect(Object.keys(m[1]!.cells)).toEqual(["a", "b"]);
    expect(m[0]!.gap).toBeNull();
  });

  it("pools capture exactly from served counts", () => {
    const t = centralTotals([loc("a", { served: 100, onward: 40, capture_pct: 40 }), loc("b", { served: 300, onward: 60, capture_pct: 20 })]);
    expect(t.capture).toBe(25);
    expect(t.visits).toBe(200);
  });

  it("does not add up rounded percentages: 60 locations with 1 of 3 make exactly a third", () => {
    const t = centralTotals(Array.from({ length: 60 }, (_, i) => loc(String(i), { served: 3, onward: 1, capture_pct: 33.3, served_prev: 0, onward_prev: 0, capture_pct_prev: null })));
    expect(t).toMatchObject({ capture: 33.3, capturePrev: null });
    expect(centralTotals([loc("a", { served: 3000, onward: 1, capture_pct: 0 })]).capture).toBe(0);
  });

  it("says when arrivals are far from what was expected, on enough hours only", () => {
    const seen = (over: Partial<CentralLocation>) => centralInsights(data([loc("a", over)]), names).find((i) => i.id === "forecast:a");
    expect(seen({ forecast_hours: 20, forecast_error: 4, forecast_actual: 6 })).toMatchObject({ tone: "info", values: { off: 4, came: 6 } });
    expect(seen({ forecast_hours: 20, forecast_error: 2.5, forecast_actual: 9 })).toBeUndefined();
    expect(seen({ forecast_hours: 3, forecast_error: 9, forecast_actual: 1 })).toBeUndefined();
  });
});
