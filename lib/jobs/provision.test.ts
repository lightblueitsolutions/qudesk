import { describe, expect, it, vi } from "vitest";
import { provisionUsers } from "./provision";

vi.mock("server-only", () => ({}));

type Answer = { error: { status?: number; code?: string } | null; data?: { user: object | null } };
function client(create: Answer, existing: Answer = { error: { status: 404, code: "user_not_found" }, data: { user: null } }) {
  const calls: string[] = [];
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    calls.push(fn === "job_provisioning_done" ? `done:${args.p_error}` : fn);
    return { data: fn === "job_provisioning_pending" ? [{ user_id: "u1", email: "a@example.test", password_hash: null }] : null, error: null };
  });
  const db = { rpc, auth: { admin: { createUser: async () => create, getUserById: async () => existing, updateUserById: async () => ({ error: null }) } } };
  return { db: db as unknown as Parameters<typeof provisionUsers>[0], calls };
}

describe("preparing a new sign-in", () => {
  it("marks it ready", async () => {
    const { db, calls } = client({ error: null });
    expect(await provisionUsers(db)).toBe(1);
    expect(calls).toEqual(["job_provisioning_pending", "done:null"]);
  });

  it("counts a try only when Supabase Auth says no", async () => {
    const { db, calls } = client({ error: { status: 422, code: "email_exists" } });
    expect(await provisionUsers(db)).toBe(0);
    expect(calls).toEqual(["job_provisioning_pending", "done:email_exists"]);
  });

  it.each([[{ status: 503 }], [{ status: 429 }], [{}]])("counts nothing while Auth is down or busy: %o", async (error) => {
    const { db, calls } = client({ error });
    expect(await provisionUsers(db)).toBe(0);
    expect(calls).toEqual(["job_provisioning_pending"]);
  });

  it("counts nothing when the second question gets no answer", async () => {
    const { db, calls } = client({ error: { status: 422, code: "x" } }, { error: { status: 500 } });
    await provisionUsers(db);
    expect(calls).toEqual(["job_provisioning_pending"]);
  });
});
