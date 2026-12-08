import { describe, expect, it } from "vitest";
import { SETTINGS } from "./registry";
import { ruleSettings } from "./rules";
import { CONTROLS, multiSelected, multiValue, refExample, refFormat } from "./controls";
import { settingOptionLabels } from "./option-labels";
import { createT, GENERIC_LABELS } from "@/lib/labels/format";

const t = createT(GENERIC_LABELS);

describe("settings rows never show raw values (D-0141)", () => {
  it("every JSON setting on a settings screen has a proper control", () => {
    const shown = [...ruleSettings(), ...SETTINGS.filter((s) => ["messages.places_away_enabled", "messages.places_away_count", "booking_links.require_code"].includes(s.key))];
    for (const s of shown.filter((x) => x.type.kind === "json")) expect(CONTROLS[s.key], s.key).toBeDefined();
    expect(ruleSettings().map((s) => s.key)).not.toContain("labels.overrides");
  });

  it("every enum and list option on a settings screen has a plain name", () => {
    for (const s of ruleSettings()) {
      const names = settingOptionLabels(s.key, t);
      const c = CONTROLS[s.key];
      const opts = s.type.kind === "enum" ? s.type.options : c && c.kind !== "ref_format" ? c.options : [];
      for (const o of opts) expect(names[o], `${s.key}: ${o}`).toBeTruthy();
    }
    expect(settingOptionLabels("counters.create_types", t).front_desk).toBe("Front desks");
  });

  it("counter types: all_types means every type, and all on is stored as all_types", () => {
    const c = CONTROLS["counters.create_types"]!;
    if (c.kind !== "multi") throw new Error("multi");
    expect(multiSelected(c, "all_types")).toEqual(["front_desk", "service", "touchpoint", "pipeline", "display"]);
    expect(multiValue(c, ["service", "front_desk"])).toEqual(["front_desk", "service"]);
    expect(multiValue(c, [...c.options])).toBe("all_types");
  });

  it("the reference example matches the database format", () => {
    const d = new Date(2026, 11, 8);
    expect(refExample(refFormat({ prefix: "BK", date: "MMDD", sequenceDigits: 3 }), d)).toBe("BK-1208-001");
    expect(refExample(refFormat({ prefix: "", date: "none", sequenceDigits: 4 }), d, 7)).toBe("0007");
    expect(refExample(refFormat({ prefix: "q", date: "YYMMDD", sequenceDigits: 2 }), d)).toBe("Q-261208-01");
  });
});
