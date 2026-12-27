import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CLOCK } from "@/lib/time/clock";
import { noticeMail, sendNoticeMails, type NoticeMail } from "./mails";

const notice = (id: string, over: Partial<NoticeMail> = {}): NoticeMail => ({ id, to: `${id}@office.example.test`, kind: "security.new_device", text: "New sign-in from Chrome on Windows.", link: "/profile", at: "2026-12-26T18:30:00Z", zone: "Asia/Kolkata", organisation: "QuDesk Demo", ...over });

describe("the email of a notice", () => {
  it("says what happened, when and where, what to do, and opens the right page", () => {
    const m = noticeMail(notice("a"), "https://desk.example.test", DEFAULT_CLOCK);
    expect(m).toMatchObject({ to: "a@office.example.test", subject: "QuDesk: New sign-in to your account", idempotencyKey: "notice-a" });
    expect(m.text).toContain("New sign-in from Chrome on Windows.\nSun, 27 Dec 2026");
    expect(m.text).toContain(", QuDesk Demo\n\nIf this was not you");
    expect(m.text).toContain("Open it: https://desk.example.test/profile");
  });

  it("ends with who helps at the organisation, when that is known", () => {
    expect(noticeMail(notice("a", { support: "Help desk, +914840001111, help@office.example.test" }), null, DEFAULT_CLOCK).text).toMatch(/\n\nNeed help\? Help desk, \+914840001111, help@office\.example\.test\n\nQuDesk$/);
    expect(noticeMail(notice("a", { support: null }), null, DEFAULT_CLOCK).text).not.toContain("Need help");
  });

  it("one refused email stops no other, and both outcomes are written down", async () => {
    const done = vi.fn(async () => {});
    const send = vi.fn(async (m: { to: string }) => { if (m.to.startsWith("b")) throw new Error("x"); return !m.to.startsWith("c"); });
    expect(await sendNoticeMails({ take: async () => ["a", "b", "c", "d"].map((x) => notice(x)), send, done, base: null, clock: DEFAULT_CLOCK })).toBe(2);
    expect(done).toHaveBeenCalledWith(["a", "d"], ["b", "c"]);
  });
});
