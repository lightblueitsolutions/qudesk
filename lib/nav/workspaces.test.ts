import { describe, expect, it } from "vitest";
import { createT } from "@/lib/labels/format";
import { GENERIC_LABELS } from "@/lib/labels/format";
import { baseCode, buildWorkspaces, workspaceCodes } from "./workspaces";

describe("workspace codes (ux-spec 4.4)", () => {
  it("follows the examples", () => {
    expect(baseCode("Reception")).toBe("RE");
    expect(baseCode("Hall desk")).toBe("HD");
    expect(baseCode("Desk 2")).toBe("D2");
    expect(baseCode("Document check")).toBe("DC");
    expect(baseCode("Kit issue", "E")).toBe("KE");
    expect(baseCode("Kit issue", "S")).toBe("KS");
  });
  it("gives duplicates a third character", () => {
    expect(workspaceCodes([{ name: "Desk counter" }, { name: "Desk clerk" }])).toEqual(["DC", "DCE"]);
  });
});

describe("workspace items", () => {
  it("orders front desk, hall desks, service counters (natural), touchpoints", () => {
    const t = createT(GENERIC_LABELS);
    const items = buildWorkspaces([
      { kind: "counter", id: "t", name: "Kit issue", type: "touchpoint", provider_name: null, count: 0 },
      { kind: "counter", id: "d10", name: "Desk 10", type: "service", provider_name: null, count: 0 },
      { kind: "counter", id: "d2", name: "Desk 2", type: "service", provider_name: "Leena K", count: 4 },
      { kind: "hall", id: "h", name: "Lounge", type: "hall", provider_name: null, count: 9 },
      { kind: "counter", id: "r", name: "Reception", type: "front_desk", provider_name: null, count: 2 },
    ], t);
    expect(items.map((i) => i.id)).toEqual(["r", "h", "d2", "d10", "t"]);
    expect(items[1]).toMatchObject({ label: "Lounge", sub: "Queue operator desk", href: "/w/hall/h", code: "LO", icon: "users" });
    expect(items[2]).toMatchObject({ label: "Desk 2 · Leena K", code: "D2" });
    expect(items[3]!.label).toBe("Desk 10");
  });

  it("shows the provider's full name, never cut at a space or a dot (D-0129)", () => {
    const t = createT(GENERIC_LABELS);
    const [item] = buildWorkspaces([{ kind: "counter", id: "d1", name: "Desk 1", type: "service", provider_name: " Dr. A Kumar ", count: 0 }], t);
    expect(item!.label).toBe("Desk 1 · Dr. A Kumar");
  });
});
