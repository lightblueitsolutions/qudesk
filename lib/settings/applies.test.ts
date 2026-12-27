import { describe, expect, it } from "vitest";
import { appliesFrom, appliesText } from "./applies";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const form = (o: Record<string, string[]>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) v.forEach((x) => f.append(k, x)); return f; };

describe("applies to all or selected (§8.10)", () => {
  it("sends the ticked ones only when Selected is chosen", () => {
    expect(appliesFrom(form({ applies: ["some"], location_ids: [A, B] }))).toEqual({ all_locations: false, location_ids: [A, B] });
    expect(appliesFrom(form({ applies: ["all"], location_ids: [A] }))).toEqual({ all_locations: true, location_ids: [] });
  });
  it("refuses what is not an id", () => expect(appliesFrom(form({ applies: ["some"], location_ids: ["x"] }))).toBeNull());
  it("writes names short, and counts the ones the reader may not see", () => {
    const names = new Map([[A, "North"], [B, "South"], ["c", "East"]]);
    expect(appliesText(null, names, "All", "others")).toBe("All");
    expect(appliesText([A, B], names, "All", "others")).toBe("North, South");
    expect(appliesText([A, B, "c", "hidden"], names, "All", "others")).toBe("North, South +2");
    expect(appliesText(["hidden"], names, "All", "others")).toBe("1 others");
    expect(appliesText([], names, "All", "others")).toBe("None");
  });
});
