import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GENERIC_LABELS, createT } from "@/lib/labels/format";
import { REPORTS } from "@/lib/reports/catalogue";
import { landingAllowed, landingNeed, landingOptions, optionsFor, startPage } from "./landing";
import { centralLink } from "./menu";
import { settingsSections } from "./settings";

const t = createT(GENERIC_LABELS);
const C1 = "11111111-1111-4111-8111-111111111111";
const C2 = "22222222-2222-4222-8222-222222222222";
const H1 = "33333333-3333-4333-8333-333333333333";
const L1 = "44444444-4444-4444-8444-444444444444";
const L2 = "55555555-5555-4555-8555-555555555555";

const records = {
  counters: [
    { id: C1, name: "Desk 1", type: "front_desk", location_id: L1, locationName: "Central", assignees: [] },
    { id: C2, name: "Room 2", type: "service", location_id: L2, locationName: "North", assignees: ["u-arjun"] },
  ],
  halls: [{ id: H1, name: "Main", location_id: L1, locationName: "Central" }],
};

describe("landing rules", () => {
  it("know every screen and refuse anything else", () => {
    for (const p of ["/today", "/live", "/bookings", "/register", "/all", "/profile", "/counter", "/notifications", `/w/${C1}`, `/w/hall/${H1}`, "/reports/wait", "/settings/users"]) {
      expect(landingNeed(p), p).not.toBeNull();
    }
    for (const p of ["/", "/reports/nope", "/settings/nope", "/w/not-a-uuid", "https://evil.example", "//evil.example", "/today?x=1", "/platform/organisations"]) {
      expect(landingNeed(p), p).toBeNull();
    }
  });

  it("follow the role's permissions", () => {
    const desk = { permissions: ["bookings.view", "visits.view"], isSuperAdmin: false, locationCount: 1 };
    expect(landingAllowed("/bookings", desk)).toBe(true);
    expect(landingAllowed("/today", desk)).toBe(false);
    expect(landingAllowed("/reports/onward", desk)).toBe(false);
    expect(landingAllowed("/all", desk)).toBe(false);
    expect(landingAllowed("/all", { ...desk, locationCount: 2 })).toBe(true);
    expect(landingAllowed("/settings/audit", { ...desk, isSuperAdmin: true })).toBe(true);
  });

  it("comparing locations needs two of them, for a super admin as well", () => {
    const boss = { permissions: [], isSuperAdmin: true };
    expect(landingAllowed("/all", { ...boss, locationCount: 1 })).toBe(false);
    expect(landingAllowed("/all", { ...boss, locationCount: 2 })).toBe(true);
    expect(centralLink({ locationCount: 1 })).toBeNull();
    expect(centralLink({ locationCount: 2 })).toMatchObject({ href: "/all" });
  });

  it("without a page of one's own: the comparison, one's counters, Today, or the profile", () => {
    const boss = { isSuperAdmin: true, locationCount: 1 };
    expect(startPage(boss)).toBe("/today");
    expect(startPage({ ...boss, locationCount: 2 })).toBe("/all");
    const desk = { isSuperAdmin: false, locationCount: 1 };
    expect(startPage(desk)).toBe("counters");
    expect(startPage({ ...desk, locationCount: 2 })).toBe("/all");
  });

  it("offer only the pages, counters and halls a user may open", () => {
    const all = landingOptions(t, records);
    const desk = optionsFor(all, { userId: "u-leena", permissions: ["bookings.view", "visits.view"], isSuperAdmin: false, locationIds: [L1] }).map((o) => o.path);
    expect(desk).toContain("/bookings");
    expect(desk).toContain(`/w/${C1}`); // nobody assigned: open to everyone at the location
    expect(desk).not.toContain(`/w/${C2}`); // another location, assigned to someone else
    expect(desk).not.toContain(`/w/hall/${H1}`); // needs calls.manage
    expect(desk).not.toContain("/today");
    const arjun = optionsFor(all, { userId: "u-arjun", permissions: ["calls.create"], isSuperAdmin: false, locationIds: [L1, L2] }).map((o) => o.path);
    expect(arjun).toContain(`/w/${C2}`);
    expect(arjun).toContain("/all");
    const boss = optionsFor(all, { userId: null, permissions: [], isSuperAdmin: true, locationIds: [L1, L2] });
    expect(boss).toHaveLength(all.length);
  });
});

describe("the database applies the same lists", () => {
  // The newest migration that defines private.landing_page_allowed.
  const dir = path.join(__dirname, "../../supabase/migrations");
  const file = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().reverse()
    .find((f) => fs.readFileSync(path.join(dir, f), "utf8").includes("function private.landing_page_allowed"))!;
  const sql = fs.readFileSync(path.join(dir, file), "utf8");
  it("for reports", () => {
    for (const r of REPORTS) expect(sql, r.id).toContain(`'${r.id}'`);
  });
  it("for settings sections and their permissions", () => {
    for (const s of settingsSections(t)) {
      const perms = s.permission.map((p) => `'${p}'`).join(", ");
      expect(sql, s.id).toContain(`when '${s.id}' then array[${perms}]`);
    }
  });
});
