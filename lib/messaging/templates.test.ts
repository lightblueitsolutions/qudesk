import { describe, expect, it } from "vitest";
import { GENERIC_LABELS, resolveLabels } from "@/lib/labels/format";
import { fillTemplate, PROVIDED_TEMPLATES, waMeLink } from "./templates";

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
});
