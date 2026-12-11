import { describe, expect, it } from "vitest";
import { idExamples } from "./location-id";
import { ruleSettings, PRINTING_KEYS } from "./rules";
import { TIME_ZONES, zoneOptions } from "@/lib/time/zones";
import { MOVED_SECTIONS, settingsSections } from "@/lib/nav/settings";
import { createT, GENERIC_LABELS } from "@/lib/labels/format";
import { SETTINGS_SCREENS, screenKey } from "./screens";

describe("settings revamp (D-0130)", () => {
  it("shows the IDs a format produces", () => {
    expect(idExamples("numeric", 3)).toBe("001, 002, 003, …");
    expect(idExamples("numeric", 9)).toBe("000001, 000002, 000003, …");
    expect(idExamples("letters", 3)).toMatch(/You type each one/);
  });

  it("always offers Asia/Kolkata and keeps a stored zone the runtime does not list", () => {
    expect(TIME_ZONES).toContain("Asia/Kolkata");
    expect(TIME_ZONES).not.toContain("Asia/Calcutta");
    expect(zoneOptions("Asia/Calcutta")[0]).toBe("Asia/Calcutta");
    expect(zoneOptions("Asia/Kolkata")).toBe(TIME_ZONES);
  });

  it("puts printing and record-backed settings on their own screens, not in Day rules", () => {
    const keys = ruleSettings().map((s) => s.key);
    for (const k of PRINTING_KEYS) expect(keys).not.toContain(k);
    expect(ruleSettings().every((s) => !s.fixed && !s.storedOn)).toBe(true);
    expect(keys.length).toBeGreaterThan(5);
  });

  it("keeps old section links working", () => {
    const ids = settingsSections(createT(GENERIC_LABELS)).map((s) => s.id);
    for (const to of Object.values(MOVED_SECTIONS)) expect(ids).toContain(to.split("?")[0]);
    for (const from of Object.keys(MOVED_SECTIONS)) expect(ids).not.toContain(from);
  });

  it("puts every Day rules row on exactly one Rule Settings screen (v6 §8, D-0156)", () => {
    const manageKeys = new Set(SETTINGS_SCREENS.filter((s) => s.actions.includes("manage")).map((s) => screenKey(s, "manage")));
    for (const s of ruleSettings()) expect(manageKeys, s.key).toContain(s.permission);
    const owners = new Set(ruleSettings().map((s) => s.permission));
    expect([...owners].sort()).toEqual(["booking_rules.manage", "checkout_rules.manage", "general_rules.manage", "prompt_rules.manage", "queue_rules.manage", "retention.manage"]);
  });
});
