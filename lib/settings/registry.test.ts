import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SETTINGS } from "./registry";

const spec = fs.readFileSync(path.resolve(__dirname, "../../docs/spec/05-settings-registry.md"), "utf8");

function section1Rows() {
  const rows: { n: number; final: string; def: string; level: string }[] = [];
  for (const line of spec.split("\n")) {
    const m = line.match(/^\|\s*(\d+)\s*\|\s*[^|]*\|\s*([^|]*)\|\s*([^|]*)\|\s*([^|]*)\|/);
    if (m) rows.push({ n: Number(m[1]), final: m[2]!.trim(), def: m[3]!.trim(), level: m[4]!.trim() });
  }
  return rows;
}

const SECTION_2_REFS = [
  "token_start", "display_prefix", "shift_caps", "who_may_book", "label_overrides", "visitor_languages", "masked_names",
  "voice_repeat", "voice_languages", "auto_print", "day_start", "time_zone", "clock", "location_word", "theme",
  "retention", "notification_channels", "user_theme",
];

describe("settings registry matches 05-settings-registry.md exactly", () => {
  const rows = section1Rows();

  it("has the 67 numbered customisations, each exactly once", () => {
    expect(rows.map((r) => r.n)).toEqual(Array.from({ length: 67 }, (_, i) => i + 1));
    for (const r of rows) expect(SETTINGS.filter((s) => s.ref === `#${r.n}`), `#${r.n}`).toHaveLength(1);
  });

  it("marks fixed rows fixed, and settings changeable", () => {
    for (const r of rows) {
      const s = SETTINGS.find((x) => x.ref === `#${r.n}`)!;
      expect(!!s.fixed, `#${r.n} ${r.final}`).toBe(r.final.startsWith("Fixed"));
      if (s.fixed) expect(s.levels).toHaveLength(0);
      else expect(s.levels.length, `#${r.n}`).toBeGreaterThan(0);
    }
  });

  it("uses the stated defaults where they are numbers or on/off", () => {
    for (const r of rows) {
      const s = SETTINGS.find((x) => x.ref === `#${r.n}`)!;
      if (typeof s.default === "number") expect(Number(r.def.match(/\d+/)?.[0]), `#${r.n}`).toBe(s.default);
      if (typeof s.default === "boolean" && /^(On|Off)\b/.test(r.def)) expect(s.default, `#${r.n}`).toBe(r.def.startsWith("On"));
    }
  });

  it("marks the settings that need a messaging connection", () => {
    for (const r of rows) {
      const s = SETTINGS.find((x) => x.ref === `#${r.n}`)!;
      if (/needs a connection/i.test(r.final)) expect(s.needsConnection, `#${r.n}`).toBe(true);
    }
  });

  it("covers every row of section 2, and nothing outside the spec and the owner's decisions", () => {
    for (const ref of SECTION_2_REFS) expect(SETTINGS.some((s) => s.ref === `§2:${ref}`), ref).toBe(true);
    for (const s of SETTINGS) {
      const ok = /^#\d+$/.test(s.ref) || SECTION_2_REFS.includes(s.ref.slice(3)) || /^owner:D-\d{4}$/.test(s.ref);
      expect(ok, `${s.key} (${s.ref}) is not in 05 or the decision log`).toBe(true);
    }
  });

  it("has unique dotted keys", () => {
    const keys = SETTINGS.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(k).toMatch(/^[a-z_]+(\.[a-z_]+)+$/);
  });

  it("owner additions are in the decision log", () => {
    const log = fs.readFileSync(path.resolve(__dirname, "../../docs/decision-log.md"), "utf8");
    for (const s of SETTINGS.filter((x) => x.ref.startsWith("owner:"))) expect(log).toContain(s.ref.slice(6));
  });
});
