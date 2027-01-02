import { describe, expect, it } from "vitest";
import { NOTHING, pickedOk } from "./types";

const LIST = [{ id: "a", name: "Urgent", needs_note: false }, { id: "o", name: "Other", needs_note: true }];

describe("a picked reason (§8.13)", () => {
  it("is complete with a pick, and with a note where the reason asks for one", () => {
    expect(pickedOk(NOTHING, LIST)).toBe(false);
    expect(pickedOk({ id: "a", note: "" }, LIST)).toBe(true);
    expect(pickedOk({ id: "o", note: " x " }, LIST)).toBe(false);
    expect(pickedOk({ id: "o", note: "bus late" }, LIST)).toBe(true);
  });
  it("words alone are never enough while there is a list, and are without one", () => {
    expect(pickedOk({ id: null, note: "some words" }, LIST)).toBe(false);
    expect(pickedOk({ id: null, note: "some words" }, null)).toBe(true);
    expect(pickedOk({ id: null, note: "xy" }, [])).toBe(false);
  });
});
