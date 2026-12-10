/** First-login setup wizard (LBIT v4.1 §2.5, D-0148). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, errorOf, makeOrg, makeUser, type Org } from "./helpers";

let org: Org;
beforeAll(async () => { org = await makeOrg("setupwiz"); });
afterAll(closeDb);

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[] = []): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};

describe("first-login setup", () => {
  it("starts not complete and lists what is missing", async () => {
    const s = await call<{ completed_at: string | null; missing: string[] }>(org.adminId, "setup_status");
    expect(s.completed_at).toBeNull();
    expect(s.missing).toEqual(expect.arrayContaining(["support", "address"]));
    const shell = (await as(org.adminId, (c) => c.query(`select public.app_shell_context() r`))).rows[0].r;
    expect(shell.entity.setup_completed).toBe(false);
  });

  it("refuses to finish while details are missing", async () => {
    expect(await errorOf(call(org.adminId, "complete_setup", [cid()]))).toBe("setup_incomplete");
  });

  it("only a Super Admin can read or finish it", async () => {
    const fd = await makeUser(org, "front_desk");
    expect(await errorOf(call(fd, "setup_status"))).toBe("forbidden");
    expect(await errorOf(call(fd, "complete_setup", [cid()]))).toBe("forbidden");
  });

  it("finishes once support, address and the location contact are in", async () => {
    await call(org.adminId, "update_organisation", [cid(), {
      support_name: "Help desk", support_email: "help@example.invalid", support_phone: "+914840001111",
      address_line1: "1 Main Road", city: "Kochi", region: "IN-KL", postal_code: "682001", address_country: "IN",
    }]);
    await call(org.adminId, "update_location", [cid(), org.locationId, { phone: "+914840002222", email: "desk@example.invalid" }]);
    expect((await call<{ missing: string[] }>(org.adminId, "setup_status")).missing).toEqual([]);
    await call(org.adminId, "complete_setup", [cid()]);
    const shell = (await as(org.adminId, (c) => c.query(`select public.app_shell_context() r`))).rows[0].r;
    expect(shell.entity.setup_completed).toBe(true);
  });
});
