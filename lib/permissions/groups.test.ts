import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "./catalogue";
import { PERMISSION_GROUPS, PERMISSION_HELP, PERMISSION_NEEDS, SENSITIVE, dependentsOf, summarise, withNeeds, withoutDependents } from "./groups";
import { ROLE_TEMPLATES } from "./templates";

const ALL = PERMISSIONS.map((p) => p.key);

describe("permission groups", () => {
  it("place every permission in exactly one group", () => {
    const seen = PERMISSION_GROUPS.flatMap((g) => g.keys);
    expect(new Set(seen).size).toBe(seen.length);
    expect([...seen].sort()).toEqual([...ALL].sort());
  });

  it("explain every permission and name only real ones", () => {
    for (const k of ALL) expect(PERMISSION_HELP[k], k).toBeTruthy();
    for (const k of [...Object.keys(PERMISSION_HELP), ...SENSITIVE, ...Object.keys(PERMISSION_NEEDS), ...Object.values(PERMISSION_NEEDS).flat()]) {
      expect(ALL, k).toContain(k);
    }
  });

  it("template roles already hold what their permissions need", () => {
    for (const t of ROLE_TEMPLATES) expect(withNeeds(t.permissions).sort(), t.key).toEqual([...t.permissions].sort());
  });
});

describe("needs", () => {
  it("adds what a permission needs, recursively", () => {
    expect(withNeeds(["bookings.no_mobile"])).toEqual(["bookings.view", "bookings.create", "bookings.no_mobile"]);
    expect(withNeeds(["reports.wait.export", "nope.nope"])).toEqual(["reports.wait.view", "reports.wait.export"]);
  });

  it("removing a permission removes what depends on it", () => {
    expect(withoutDependents(["bookings.view", "bookings.create", "bookings.no_mobile", "visits.view"], "bookings.view")).toEqual(["visits.view"]);
    expect(dependentsOf("bookings.view").sort()).toEqual(["bookings.cancel", "bookings.create", "bookings.edit", "bookings.no_mobile"]);
    expect(dependentsOf("live.view")).toEqual([]);
  });

  it("summarises by group", () => {
    const s = summarise(["live.view", "reports.view"]);
    const m = s.find((x) => x.group === "monitoring")!;
    expect(m.held).toBe(2);
    expect(m.total).toBe(4 + 1 + 2 * 16); // live, Today, compare, own stats; all reports; view and export per report
    expect(s.reduce((n, x) => n + x.total, 0)).toBe(ALL.length);
  });
});
