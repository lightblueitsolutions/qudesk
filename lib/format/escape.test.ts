import { describe, expect, it } from "vitest";
import { escapeHtml } from "./escape";

describe("escapeHtml (v6.1 §1.3)", () => {
  it("escapes the five HTML characters", () => {
    expect(escapeHtml(`<b class="x">Tom & 'Jo'</b>`)).toBe("&lt;b class=&quot;x&quot;&gt;Tom &amp; &#39;Jo&#39;&lt;/b&gt;");
  });
  it("turns null, undefined and numbers into text", () => {
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(undefined)).toBe("");
    expect(escapeHtml(42)).toBe("42");
  });
});
