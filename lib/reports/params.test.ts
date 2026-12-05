import { describe, expect, it } from "vitest";
import { parseFilters, toQuery, toRunParams } from "./params";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const locs = [{ id: A }, { id: B }];

describe("report filters", () => {
  it("defaults to 4 weeks at the current location", () => {
    const f = parseFilters({}, ["none"]);
    expect(f).toMatchObject({ period: "4w", scope: "current", split: "none", group: false });
    expect(toRunParams(f, locs, A)).toEqual({ location_ids: [A], split: "none", group_by_location: false, period: "4w" });
  });

  it("all locations, grouped, with a custom range, weekday and hour range", () => {
    const f = parseFilters({ period: "custom", from: "2026-11-01", to: "2026-11-30", loc: "all", group: "1", weekday: "3", hfrom: "9", hto: "11", split: "hour" },
      ["none", "hour"]);
    expect(toRunParams(f, locs, A)).toEqual({
      location_ids: [A, B], split: "hour", group_by_location: true, from: "2026-11-01", to: "2026-11-30", weekdays: [3], hours: [9, 10, 11],
    });
    expect(parseFilters(Object.fromEntries(new URLSearchParams(toQuery(f))), ["none", "hour"])).toEqual(f);
  });

  it("ignores a location the user does not hold, bad values and unsupported splits", () => {
    const f = parseFilters({ loc: "33333333-3333-4333-8333-333333333333", weekday: "9", split: "hour", provider: "x" }, ["none"]);
    expect(toRunParams(f, locs, B)).toEqual({ location_ids: [B], split: "none", group_by_location: false, period: "4w" });
  });
});
