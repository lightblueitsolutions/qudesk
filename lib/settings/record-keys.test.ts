import { describe, expect, it } from "vitest";
import { RECORD_KEYS } from "./record-keys";
import { SETTINGS } from "./registry";

/** A setting the server follows and no screen shows is a setting nobody can change. */
describe("every setting of one record stands on the form of that record", () => {
  /** Columns of the {user} itself: the look in My profile, the start page on their form. */
  const ELSEWHERE = ["user.theme", "user.landing_page"];
  const own = SETTINGS.filter((s) => !ELSEWHERE.includes(s.key) && !s.fixed && !s.hidden && !s.storedOn && !s.levels.includes("organisation") && !s.levels.includes("location"));

  it("each is on the form of its level", () => {
    for (const s of own) expect((RECORD_KEYS as Record<string, readonly string[]>)[s.levels[0]!] ?? [], `${s.ref} ${s.key}`).toContain(s.key);
  });

  it("and no form names a setting that cannot be set there", () => {
    for (const [level, keys] of Object.entries(RECORD_KEYS)) for (const k of keys) expect(SETTINGS.find((s) => s.key === k)?.levels, k).toContain(level);
  });
});
