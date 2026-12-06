import { describe, expect, it } from "vitest";
import { tvLine } from "./phrases";

describe("tvLine", () => {
  it("joins each language, English first", () => {
    expect(tvLine("next", ["en", "ml"])).toBe("Next · അടുത്തത്");
  });
  it("falls back to English for a language with no text, without repeating it", () => {
    expect(tvLine("next", ["en", "xx"])).toBe("Next");
    expect(tvLine("recall", [])).toBe("Recall");
  });
});
