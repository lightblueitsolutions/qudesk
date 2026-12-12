import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildAuthEmails, verifyHookSignature } from "./auth-hook";

const rawKey = Buffer.from("a test-only hook key, 32 bytes!!");
const secret = `v1,whsec_${rawKey.toString("base64")}`;
const now = 1_765_600_000;

function sign(id: string, ts: string, body: string, key = rawKey) {
  return `v1,${createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64")}`;
}

describe("verifyHookSignature", () => {
  const body = '{"a":1}';
  const ts = String(now);
  it("accepts a correct signature", () => {
    expect(verifyHookSignature(secret, { id: "msg_1", timestamp: ts, signature: sign("msg_1", ts, body) }, body, now)).toBe(true);
  });
  it("accepts one good signature among several", () => {
    const sig = `v1,AAAA ${sign("msg_1", ts, body)}`;
    expect(verifyHookSignature(secret, { id: "msg_1", timestamp: ts, signature: sig }, body, now)).toBe(true);
  });
  it("accepts the secret without the v1,whsec_ prefix", () => {
    expect(verifyHookSignature(rawKey.toString("base64"), { id: "msg_1", timestamp: ts, signature: sign("msg_1", ts, body) }, body, now)).toBe(true);
  });
  it("refuses a changed body, id or key", () => {
    const sig = sign("msg_1", ts, body);
    expect(verifyHookSignature(secret, { id: "msg_1", timestamp: ts, signature: sig }, '{"a":2}', now)).toBe(false);
    expect(verifyHookSignature(secret, { id: "msg_2", timestamp: ts, signature: sig }, body, now)).toBe(false);
    const other = sign("msg_1", ts, body, Buffer.from("another key entirely, 32 bytes!!"));
    expect(verifyHookSignature(secret, { id: "msg_1", timestamp: ts, signature: other }, body, now)).toBe(false);
  });
  it("refuses an old or future timestamp", () => {
    const old = String(now - 301);
    expect(verifyHookSignature(secret, { id: "m", timestamp: old, signature: sign("m", old, body) }, body, now)).toBe(false);
    const future = String(now + 301);
    expect(verifyHookSignature(secret, { id: "m", timestamp: future, signature: sign("m", future, body) }, body, now)).toBe(false);
  });
  it("refuses missing headers or an empty secret", () => {
    const sig = sign("m", ts, body);
    expect(verifyHookSignature("", { id: "m", timestamp: ts, signature: sig }, body, now)).toBe(false);
    expect(verifyHookSignature(secret, { id: null, timestamp: ts, signature: sig }, body, now)).toBe(false);
    expect(verifyHookSignature(secret, { id: "m", timestamp: ts, signature: null }, body, now)).toBe(false);
  });
});

describe("buildAuthEmails", () => {
  const user = { email: "staff.one@example.test" };
  it("sends a code-only sign-in email for magiclink", () => {
    const r = buildAuthEmails({ user, email_data: { email_action_type: "magiclink", token: "123456" } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.emails).toHaveLength(1);
    expect(r.emails[0]!.to).toBe(user.email);
    expect(r.emails[0]!.subject).toBe("QuDesk: your sign-in code 123456");
    expect(r.emails[0]!.text).toContain("123456");
    expect(r.emails[0]!.html).not.toMatch(/href|https?:/);
    expect(r.emails[0]!.text).not.toMatch(/https?:/);
  });
  it("handles reauthentication, recovery, invite and signup", () => {
    for (const t of ["reauthentication", "recovery", "invite", "signup", "email"]) {
      const r = buildAuthEmails({ user, email_data: { email_action_type: t, token: "654321" } });
      expect(r.ok, t).toBe(true);
      if (r.ok) expect(r.emails[0]!.text).toContain("654321");
    }
  });
  it("never puts a non-numeric token into a mail", () => {
    const r = buildAuthEmails({ user, email_data: { email_action_type: "magiclink", token: "7d5b7b1964cf5d38" } });
    expect(r).toEqual({ ok: false, reason: "missing_fields" });
  });
  it("sends two emails for a secure email change, codes to the right addresses", () => {
    const r = buildAuthEmails({
      user: { email: "old@example.test", new_email: "new@example.test" },
      email_data: { email_action_type: "email_change", token: "111111", token_new: "222222" },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.emails.map((e) => [e.to, e.text.includes("111111"), e.text.includes("222222")])).toEqual([
      ["old@example.test", true, false],
      ["new@example.test", false, true],
    ]);
  });
  it("sends one email to the new address when secure email change is off", () => {
    const r = buildAuthEmails({
      user: { email: "old@example.test", new_email: "new@example.test" },
      email_data: { email_action_type: "email_change", token: "333333", token_new: "" },
    });
    expect(r.ok && r.emails.map((e) => e.to)).toEqual(["new@example.test"]);
  });
  it("sends a notice without any code for notification types", () => {
    const r = buildAuthEmails({ user, email_data: { email_action_type: "password_changed_notification" } });
    expect(r.ok && r.emails[0]!.subject).toBe("QuDesk: your password was changed");
  });
  it("refuses unknown types and missing addresses", () => {
    expect(buildAuthEmails({ user, email_data: { email_action_type: "something_else", token: "123456" } })).toEqual({ ok: false, reason: "unknown_type" });
    expect(buildAuthEmails({ user: {}, email_data: { email_action_type: "magiclink", token: "123456" } })).toEqual({ ok: false, reason: "missing_fields" });
  });
});
