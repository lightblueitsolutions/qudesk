import { describe, expect, it } from "vitest";
import { createT, formatText, GENERIC_LABELS, lowerFirst, resolveLabels } from "./format";

describe("label resolution", () => {
  it("uses the generic pack when nothing is overridden", () => {
    expect(GENERIC_LABELS.person.singular).toBe("Visitor");
    expect(GENERIC_LABELS.hall.plural).toBe("Waiting areas");
  });

  it("applies organisation then location overrides, most specific wins", () => {
    const labels = resolveLabels(
      { provider: { singular: "Advisor", plural: "Advisors" }, person: { singular: "Customer", plural: "Customers" } },
      { provider: { singular: "Teller", plural: "Tellers" } },
    );
    expect(labels.provider.singular).toBe("Teller");
    expect(labels.person.plural).toBe("Customers");
    expect(labels.token.singular).toBe("Token");
  });

  it("falls back to the singular when an override gives no plural", () => {
    const labels = resolveLabels({ hall: { singular: "Lounge" } });
    expect(labels.hall.plural).toBe("Lounge");
  });

  it("ignores blank override values", () => {
    const labels = resolveLabels({ token: { singular: "  ", plural: "" } });
    expect(labels.token.singular).toBe("Token");
  });
});

describe("placeholders", () => {
  const labels = resolveLabels({ provider: { singular: "Advisor", plural: "Advisors" } });

  it("keeps sentence case mid-sentence and capitalises at the start", () => {
    expect(formatText("Book {token}", labels)).toBe("Book token");
    expect(formatText("{Provider} will overrun by about {minutes} min", labels, { minutes: 13 })).toBe(
      "Advisor will overrun by about 13 min",
    );
    expect(formatText("All {location_plural}", labels)).toBe("All locations");
  });

  it("does not lower acronyms", () => {
    expect(lowerFirst("KYC desk")).toBe("KYC desk");
    const l = resolveLabels({ counter: { singular: "KYC desk", plural: "KYC desks" } });
    expect(formatText("Go to {counter}", l)).toBe("Go to KYC desk");
  });

  it("leaves unknown placeholders visible", () => {
    expect(formatText("Hello {nobody}", labels)).toBe("Hello {nobody}");
  });

  it("values win over label keys", () => {
    expect(formatText("{counter}", labels, { counter: "Desk 2" })).toBe("Desk 2");
  });

  it("t.word returns the stored form", () => {
    const t = createT(labels);
    expect(t.word("provider", true)).toBe("Advisors");
    expect(t("Call next {token}")).toBe("Call next token");
  });
});
