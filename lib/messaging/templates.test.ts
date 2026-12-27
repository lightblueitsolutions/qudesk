import { describe, expect, it } from "vitest";
import { GENERIC_LABELS, resolveLabels } from "@/lib/labels/format";
import { ALLOWED_FIELDS, fillTemplate, isNewKind, MESSAGE_KINDS, messageLanguages, PROVIDED_MESSAGES, PROVIDED_TEMPLATES, SAMPLE_VALUES, smsLength, templateFields, unknownFields, waMeLink } from "./templates";

describe("message templates", () => {
  const values = { reference: "BK-1207-024", organisation: "Demo", location: "Main", date: "Mon, 07 Dec", bracket: "9:00 AM", provider: "Leena" };
  it("fills words and values", () => {
    expect(fillTemplate(PROVIDED_TEMPLATES["messages.booking_reference_template"], GENERIC_LABELS, values))
      .toBe("Booking reference BK-1207-024 at Demo, Main: Mon, 07 Dec, 9:00 AM, with Leena. Show this when you arrive.");
  });
  it("uses the tenant's word", () => {
    const labels = resolveLabels({ booking_ref: { singular: "Ticket code", plural: "Ticket codes" } });
    expect(fillTemplate(PROVIDED_TEMPLATES["messages.booking_reference_template"], labels, values)).toMatch(/^Ticket code BK-1207-024/);
  });
  it("builds a wa.me link with digits only", () => {
    expect(waMeLink("+91 98765 43210", "Hi there")).toBe("https://wa.me/919876543210?text=Hi%20there");
  });

  it("lets each message use only its own fields (v6.1 §11.4)", () => {
    expect(ALLOWED_FIELDS.token_issued).toEqual(["organisation", "location", "token"]);
    expect(unknownFields("token_issued", "{{token}} at {{location}}")).toEqual([]);
    expect(unknownFields("token_issued", "{{token}} with {{provider}} {{nme}}")).toEqual(["provider", "nme"]);
  });
  it("has a sample value for every field of every message", () => {
    for (const k of MESSAGE_KINDS) for (const f of ALLOWED_FIELDS[k]) expect(SAMPLE_VALUES[f], `${k}.${f}`).toBeTruthy();
    for (const k of MESSAGE_KINDS) for (const lang of messageLanguages(k))
      expect(templateFields(PROVIDED_MESSAGES[k][lang]!).every((f) => ALLOWED_FIELDS[k].includes(f))).toBe(true);
  });
  it("counts SMS length and parts", () => {
    expect(smsLength("")).toEqual({ chars: 0, segments: 0, unicode: false });
    expect(smsLength("a".repeat(160))).toEqual({ chars: 160, segments: 1, unicode: false });
    expect(smsLength("a".repeat(161))).toEqual({ chars: 161, segments: 2, unicode: false });
    expect(smsLength("€").chars).toBe(2);
    expect(smsLength("നമ്പർ")).toMatchObject({ unicode: true, segments: 1 });
    expect(smsLength("ന".repeat(71))).toEqual({ chars: 71, segments: 2, unicode: true });
  });
  it("marks a message New for 30 days after it was added", () => {
    expect(isNewKind("token_issued", new Date("2026-12-12T00:00:00Z"))).toBe(true);
    expect(isNewKind("token_issued", new Date("2027-01-05T00:00:00Z"))).toBe(false);
  });
});
