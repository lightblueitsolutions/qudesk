/** Which way a staff code travels (D-0444). The database decides; without an answer it goes by email. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";

const world = vi.hoisted(() => ({ way: "email" as string | null, error: false, mails: [] as { to: string; text: string }[], asked: [] as Record<string, unknown>[], kicked: 0, within: undefined as number | undefined }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/email/send", () => ({ sendStaffEmail: async (m: { to: string; text: string }, within?: number) => { world.mails.push(m); world.within = within; return { ok: true, id: "1" }; } }));
vi.mock("@/lib/jobs/auth", () => ({ kickOutbox: (now?: boolean) => void (world.kicked += now ? 1 : 0) }));
vi.mock("@/lib/supabase/server", () => ({
  serverRpcSecret: () => "s",
  supabaseAnon: () => ({ rpc: (_: string, args: Record<string, unknown>) => ({ abortSignal: async () => { world.asked.push(args); if (world.error) throw new Error("down"); return { data: world.way, error: null }; } }) }),
}));
import { POST } from "@/app/api/auth/send-email/route";

const KEY = Buffer.from("a-secret-for-the-test-only");
const USER = "0b3c1e0e-1d2f-4a51-9a52-6c7f8e9d0a1b";
function hook(type: string) {
  const body = JSON.stringify({ user: { id: USER, email: "asha@example.test" }, email_data: { token: "123456", email_action_type: type } });
  const at = String(Math.floor(Date.now() / 1000));
  const signature = `v1,${createHmac("sha256", KEY).update(`m1.${at}.${body}`).digest("base64")}`;
  return POST(new Request("https://app.example.test/api/auth/send-email", { method: "POST", body, headers: { "webhook-id": "m1", "webhook-timestamp": at, "webhook-signature": signature } }));
}
beforeEach(() => { Object.assign(world, { way: "email", error: false, mails: [], asked: [], kicked: 0 }); process.env.SEND_EMAIL_HOOK_SECRET = `v1,whsec_${KEY.toString("base64")}`; });

describe("the code of a sign-in", () => {
  it("goes to the mobile and not by email when the database took it", async () => {
    world.way = "mobile";
    expect((await hook("magiclink")).status).toBe(200);
    expect(world.asked).toEqual([{ p_secret: "s", p_user_id: USER, p_code: "123456" }]);
    expect(world.mails).toEqual([]);
    expect(world.kicked).toBe(1);
  });
  it("goes by email otherwise, also when the database does not answer", async () => {
    await hook("magiclink");
    world.error = true;
    await hook("magiclink");
    expect(world.mails.map((m) => m.to)).toEqual(["asha@example.test", "asha@example.test"]);
    expect(world.kicked).toBe(0);
    // Supabase waits 5 seconds for the whole answer.
    expect(world.within).toBeGreaterThan(1000);
    expect(world.within).toBeLessThanOrEqual(4000);
  });
  it("of an invite, a password reset or a new address always goes by email", async () => {
    world.way = "mobile";
    await hook("recovery");
    await hook("invite");
    expect(world.asked).toEqual([]);
    expect(world.mails).toHaveLength(2);
  });
});
