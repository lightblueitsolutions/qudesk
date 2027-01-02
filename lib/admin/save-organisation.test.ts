/** What the Organisation form sends on: nothing that nobody changed (D-0467). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("@/lib/jobs/auth", () => ({ kickJob: () => undefined }));
vi.mock("@/lib/context/shell", () => ({ loadShell: async () => ({ kind: "none" }) }));
vi.mock("@/lib/admin/data", () => ({ getOrganisation: async () => null }));
vi.mock("@/lib/server/rpc", () => ({ rpc: async (name: string, args: { p: Record<string, unknown> }) => { if (name === "update_organisation") sent.push(args.p); return { ok: true, data: null }; } }));
import { saveOrganisationAction } from "./actions";

const save = async (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ name: "Demo", default_country: "IN", ...o })) f.set(k, v);
  expect(await saveOrganisationAction({}, f)).toMatchObject({ ok: true });
  return sent.at(-1)!;
};
beforeEach(() => { sent.length = 0; });

describe("the Organisation form", () => {
  it("leaves the word for the head of a location alone unless it was changed", async () => {
    const was = { "was:location_head": JSON.stringify(["Head", "Heads"]) };
    expect(await save({ ...was, location_head: "Head", location_head_plural: "Heads" })).not.toHaveProperty("location_head");
    expect(await save({ ...was, location_head: "Lead", location_head_plural: "Leads" })).toMatchObject({ location_head: "Lead", location_head_plural: "Leads" });
  });
  it("lets the financial year follow the country until a month was chosen", async () => {
    expect(await save({ "was:financial_year_start": "", financial_year_start: "4" })).toMatchObject({ financial_year_start: "" });
    expect(await save({ "was:financial_year_start": "", financial_year_start: "1" })).toMatchObject({ financial_year_start: "1" });
    expect(await save({ "was:financial_year_start": "4", financial_year_start: "4" }), "once chosen it stays, also when it is the usual one").toMatchObject({ financial_year_start: "4" });
  });
});
