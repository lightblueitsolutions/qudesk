import { describe, expect, it } from "vitest";
import { displayHealth } from "./display";

const now = Date.parse("2026-12-07T10:00:00Z"); // 3:30 PM in Kolkata
const at = (msAgo: number) => new Date(now - msAgo).toISOString();
const h = (last: string | null, paired = true) => displayHealth({ paired, last_heartbeat_at: last, paired_at: null }, now, "Asia/Kolkata", "12h", "ddd, DD MMM YYYY", "TV");

describe("screen health chip", () => {
  it("online under 90 s", () => expect(h(at(40_000))).toMatchObject({ tone: "ok", text: "TV online" }));
  it("offline minutes today; red from 5 minutes", () => {
    expect(h(at(3 * 60_000))).toMatchObject({ tone: "warn", text: "TV offline 3 min" });
    expect(h(at(12 * 60_000))).toMatchObject({ tone: "bad", text: "TV offline 12 min" });
    expect(h(at(125 * 60_000)).text).toBe("TV offline 2 h 5 min");
  });
  it("last online yesterday with the time", () => {
    expect(h("2026-12-06T15:44:00Z").text).toBe("TV last online yesterday 9:14 PM");
    expect(h("2026-12-01T15:44:00Z").text).toBe("TV last online 01 Dec 9:14 PM");
  });
  it("not paired and never seen", () => {
    expect(h(null, false).text).toBe("TV not paired");
    expect(h(null).text).toBe("TV not seen yet");
  });
});
