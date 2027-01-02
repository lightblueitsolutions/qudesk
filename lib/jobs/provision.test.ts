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

  const people = (n: number, create: (id: string) => Answer, existing: (id: string) => Answer) => {
    const tried: string[] = [];
    const ready: string[] = [];
    const rpc = async (fn: string, args: Record<string, unknown>) => {
      if (fn === "job_provisioning_done") ready.push(`${args.p_user_id}:${args.p_error}`);
      return { data: Array.from({ length: n }, (_, i) => ({ user_id: `u${i + 1}`, email: "a@example.test", password_hash: null })), error: null };
    };
    const admin = {
      createUser: async (u: { id: string }) => { tried.push(u.id); return create(u.id); },
      getUserById: async (id: string) => existing(id),
      updateUserById: async () => ({ error: null }),
    };
    return { db: { rpc, auth: { admin } } as unknown as Parameters<typeof provisionUsers>[0], tried, ready };
  };
  const missing: Answer = { error: { status: 404 }, data: { user: null } };

  it("one person Auth cannot handle never holds up the people after them", async () => {
    const { db, tried, ready } = people(3, (id) => ({ error: id === "u1" ? { status: 500 } : null }), () => missing);
    expect(await provisionUsers(db)).toBe(2);
    expect(tried).toEqual(["u1", "u2", "u3"]);
    expect(ready).toEqual(["u2:null", "u3:null"]);
  });

  it("an account that exists counts as ready, also behind a broken answer", async () => {
    const { db, ready } = people(1, () => ({ error: { status: 500 } }), () => ({ error: null, data: { user: {} } }));
    expect(await provisionUsers(db)).toBe(1);
    expect(ready).toEqual(["u1:null"]);
  });

  it("stops after three people when Auth is down", async () => {
    const { db, tried, ready } = people(20, () => ({ error: {} }), () => ({ error: {} }));
    expect(await provisionUsers(db)).toBe(0);
    expect(tried).toHaveLength(3);
    expect(ready).toEqual([]);
  });
});
