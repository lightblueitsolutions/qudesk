import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createT, GENERIC_LABELS } from "@/lib/labels/format";
import { EVENT_TEXT, eventText } from "./event-text";

describe("the log on Live view", () => {
  it("has words for every kind of event the database writes", () => {
    const sql = readdirSync("supabase/migrations").map((f) => readFileSync(`supabase/migrations/${f}`, "utf8")).join("\n");
    const kinds = new Set([...sql.matchAll(/write_event\([^;]{0,120}?'([a-z_]+\.[a-z_]+)'/g)].map((m) => m[1]!));
    expect(kinds.size).toBeGreaterThan(15);
    expect([...kinds].filter((k) => !(k in EVENT_TEXT))).toEqual([]);
  });
  it("leaves no key and no brace on the screen", () => {
    const t = createT(GENERIC_LABELS);
    for (const k of Object.keys(EVENT_TEXT)) expect(t(EVENT_TEXT[k]!)).not.toMatch(/[{}_]/);
    expect(eventText("order.sent_out")).toBe("Order sent out");
  });
});
