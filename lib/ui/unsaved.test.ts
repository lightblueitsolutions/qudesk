import { describe, expect, it } from "vitest";
import { hasUnsaved, setUnsaved } from "./unsaved";

describe("unsaved changes", () => {
  it("counts a dirty form until it is clean again", () => {
    expect(hasUnsaved(null)).toBe(false);
    setUnsaved("a", true);
    setUnsaved("b", true);
    setUnsaved("a", false);
    expect(hasUnsaved(null)).toBe(true);
    setUnsaved("b", false);
    expect(hasUnsaved(null)).toBe(false);
  });
  it("counts an open dialog with a form", () => {
    expect(hasUnsaved({ querySelector: () => ({}) as Element } as Pick<Document, "querySelector">)).toBe(true);
    expect(hasUnsaved({ querySelector: () => null } as Pick<Document, "querySelector">)).toBe(false);
  });
});
