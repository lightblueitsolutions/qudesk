import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createT, resolveLabels } from "@/lib/labels/format";
import { CONSENT_LINE } from "./consent-line";

const ROOT = path.resolve(__dirname, "..", "..");
const sources = (dir: string): string[] => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? sources(p) : /\.(tsx?|sql)$/.test(e.name) && !e.name.endsWith(".test.ts") ? [p] : [];
});

describe("the consent line", () => {
  it("reads in plain words with every placeholder filled", () => {
    expect(createT(resolveLabels())(CONSENT_LINE, { org: "Demo" })).toMatch(
      /^Your name and mobile are kept by Demo for bookings and visit updates, shared across its locations\. To have them removed, ask at the front desk\.$/i);
  });

  it("no text a visitor sees offers a reply that nobody reads (D-0255)", () => {
    const offers = ["app", "components", "lib", "supabase/seed"].flatMap(sources)
      .filter((f) => /\breply\s+["'“]?stop\b|\btext\s+stop\b/i.test(fs.readFileSync(path.join(ROOT, f), "utf8")));
    expect(offers).toEqual([]);
  });
});
