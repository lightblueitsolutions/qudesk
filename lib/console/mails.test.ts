import { describe, expect, it, vi } from "vitest";
import { noticeEmail, sendNotices } from "./mails";

const lock = (step: string, who: string | null = "Asha Test") => ({ id: 1, kind: "lock", at: "2026-12-26T10:00:00Z", detail: { locked: ["account"], step, who, ip: "10.0.0.1", device: "" } });

describe("emails to the Product Admins", () => {
  it("say how far the wrong tries got, and whose name it was", () => {
    expect(noticeEmail([lock("details", null)]).text).toContain("Nothing was opened.");
    expect(noticeEmail([lock("details", null)]).text).not.toContain("Product Admin:");
    expect(noticeEmail([lock("app")]).text).toMatch(/password were right.*change your password now.*Product Admin: Asha Test/);
    const inside = noticeEmail([lock("confirm")]).text;
    expect(inside).toContain("somebody who was signed in");
    expect(inside).not.toContain("Nothing was opened");
  });

  const run = async (answers: Record<string, boolean>) => {
    const rpc = vi.fn(async (fn: string) => (fn === "console_mails_due" ? { to: Object.keys(answers), notices: [lock("details")] } : null));
    const sent = await sendNotices({ rpc: rpc as never, sendEmail: async (m) => answers[m.to]! });
    return { sent, marked: rpc.mock.calls.find((x) => x[0] === "console_mails_sent") as unknown[] | undefined };
  };
  it("one address that refuses mail does not make the others get it again", async () => {
    const r = await run({ "a@example.test": true, "b@example.test": false });
    expect(r.sent).toBe(1);
    expect(r.marked?.[1]).toEqual({ p_ids: [1], p_refused: 1 });
  });
  it("are kept for the next minute when nobody got them", async () => {
    expect(await run({ "a@example.test": false })).toEqual({ sent: 0, marked: undefined });
  });
});
