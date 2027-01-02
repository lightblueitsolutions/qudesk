import { describe, expect, it } from "vitest";
import { parseFilters, toQuery, toRunParams } from "./params";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const locs = [{ id: A }, { id: B }];
const year = { today: "2026-12-27", start: 4 };

describe("report filters", () => {
  it("defaults to 4 weeks at the current location", () => {
    const f = parseFilters({}, { splits: ["none"] });
    expect(f).toMatchObject({ period: "4w", scope: "current", split: "none", group: false });
    expect(toRunParams(f, locs, A, year)).toEqual({ location_ids: [A], split: "none", group_by_location: false, period: "4w" });
  });

  it("all locations, grouped, with a custom range, weekday and hour range", () => {
    const f = parseFilters({ period: "custom", from: "2026-11-01", to: "2026-11-30", loc: "all", group: "1", weekday: "3", hfrom: "9", hto: "11", split: "hour" },
      { splits: ["none", "hour"] });
    expect(toRunParams(f, locs, A, year)).toEqual({
      location_ids: [A, B], split: "hour", group_by_location: true, from: "2026-11-01", to: "2026-11-30", weekdays: [3], hours: [9, 10, 11],
    });
    expect(parseFilters(Object.fromEntries(new URLSearchParams(toQuery(f))), { splits: ["none", "hour"] })).toEqual(f);
  });

  it("the financial year follows the month it starts in", () => {
    const run = (period: string, start = 4) => toRunParams(parseFilters({ period }, { splits: ["none"] }), locs, A, { ...year, start });
    expect(run("fy")).toEqual({ location_ids: [A], split: "none", group_by_location: false, from: "2026-04-01", to: "2026-12-27" });
    expect(run("lfy", 1)).toMatchObject({ from: "2025-01-01", to: "2025-12-31" });
  });

  it("ignores a location the user does not hold, bad values and unsupported splits", () => {
    const f = parseFilters({ loc: "33333333-3333-4333-8333-333333333333", weekday: "9", split: "hour", provider: "x" }, { splits: ["none"] });
    expect(toRunParams(f, locs, B, year)).toEqual({ location_ids: [B], split: "none", group_by_location: false, period: "4w" });
  });

  it("does not read a filter the report has no figures for", () => {
    const sp = { provider: A, hfrom: "9", weekday: "3" };
    expect(toRunParams(parseFilters(sp, { splits: ["none"] }), locs, B, year)).toMatchObject({ provider_id: A, weekdays: [3] });
    expect(toRunParams(parseFilters(sp, { splits: ["none"], without: ["provider", "hours"] }), locs, B, year)).toEqual({
      location_ids: [B], split: "none", group_by_location: false, period: "4w", weekdays: [3] });
  });

  it("an hour range may run over midnight", () => {
    const hours = (hfrom?: string, hto?: string) => toRunParams(parseFilters({ hfrom, hto }, { splits: ["none"] }), locs, A, year).hours;
    expect(hours("22", "2")).toEqual([22, 23, 0, 1, 2]);
    expect(hours("9", "9")).toEqual([9]);
    expect(hours("22")).toEqual([22, 23]);
    expect(hours(undefined, "2")).toEqual([0, 1, 2]);
  });
});
