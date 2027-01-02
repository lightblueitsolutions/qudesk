/** v6.1 §11.4 (D-0209): provider-bound texts send the last approved text until a new one is approved. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asCommit as as, cid, closeDb, db, errorOf, makeOrg, type Org } from "./helpers";

let org: Org;

const save = (kind: string, body: string | null, id: string | null, lang = "ml") =>
  as(org.adminId, (c) => c.query(`select public.save_message_template($1, null, $2, $3, $4, $5)`, [cid(), kind, lang, body, id]));
const decide = (kind: string, status: string, lang = "ml") =>
  as(org.adminId, (c) => c.query(`select public.set_message_template_approval($1, null, $2, $3, $4)`, [cid(), kind, lang, status]));
const setting = (key: string, value: string) =>
  as(org.adminId, (c) => c.query(`select public.set_setting($1, 'organisation', null, $2, to_jsonb($3::text))`, [cid(), key, value]));
const sent = async (kind: string, lang = "ml") =>
  (await (await db()).query(`select private.template_for($1, null, $2, $3) t`, [org.entityId, kind, lang])).rows[0].t;
const status = async (kind: string, lang = "ml") =>
  (await (await db()).query(`select approval_status s from public.message_templates where entity_id = $1 and kind = $2 and language = $3`,
    [org.entityId, kind, lang])).rows[0].s;

beforeAll(async () => {
  org = await makeOrg("tplapproval");
});
afterAll(closeDb);

describe("template approval", () => {
  it("uses a text with no provider template ID as saved", async () => {
    await save("places_away", "Soon: {{token}}", null);
    expect(await status("places_away")).toBe("approved");
    expect((await sent("places_away")).body).toBe("Soon: {{token}}");
  });

  it("holds an edited provider text until it is approved, sending the last approved one", async () => {
    await save("ready_for_pickup", "Ready: {{token}}", "T-1");
    expect(await status("ready_for_pickup")).toBe("pending");
    expect(await sent("ready_for_pickup")).toMatchObject({ body: null, provider_template_id: null });
    await decide("ready_for_pickup", "approved");
    expect(await sent("ready_for_pickup")).toMatchObject({ body: "Ready: {{token}}", provider_template_id: "T-1" });

    await save("ready_for_pickup", "Collect {{token}} at {{counter}}", "T-2");
    expect(await status("ready_for_pickup")).toBe("pending");
    expect(await sent("ready_for_pickup")).toMatchObject({ body: "Ready: {{token}}", provider_template_id: "T-1" });
    await decide("ready_for_pickup", "rejected");
    expect(await status("ready_for_pickup")).toBe("rejected");
    expect(await sent("ready_for_pickup")).toMatchObject({ body: "Ready: {{token}}", provider_template_id: "T-1" });

    // Going back to the approved text needs no new approval.
    await save("ready_for_pickup", "Ready: {{token}}", "T-1");
    expect(await status("ready_for_pickup")).toBe("approved");
  });

  it("keeps the language the template was approved in at WhatsApp, as a part of the approval", async () => {
    const saveIn = (language: string | null) => as(org.adminId, (c) =>
      c.query(`select public.save_message_template(p_client_event_id := $1, p_location_id := null, p_kind := 'places_away', p_language := 'en', p_body := null, p_provider_template_id := 'near', p_provider_language := $2)`, [cid(), language]));
    await saveIn("en_US");
    await decide("places_away", "approved", "en");
    expect(await sent("places_away", "en")).toEqual({ body: null, provider_template_id: "near", provider_language: "en_US" });
    // The same words in another language are another template there: the approved one goes on until it is approved too.
    await saveIn("en_GB");
    expect(await status("places_away", "en")).toBe("pending");
    expect((await sent("places_away", "en")).provider_language).toBe("en_US");
    expect(await errorOf(saveIn("English"))).toBe("invalid_value");
    // The website of the version before this one does not know the field.
    await save("places_away", null, "near", "en");
    expect((await sent("places_away", "en")).provider_language).toBe("en_US");
  });

  it("refuses a decision when nothing is waiting", async () => {
    expect(await errorOf(decide("ready_for_pickup", "approved"))).toBe("template_not_pending");
    expect(await errorOf(decide("tv_offline", "approved"))).toBe("template_not_pending");
  });

  it("treats a change to the English token text setting as an edit", async () => {
    await setting("messages.token_template", "Number {{token}}");
    await save("token_issued", null, "T-9", "en");
    await decide("token_issued", "approved", "en");
    expect((await sent("token_issued", "en")).body).toBe("Number {{token}}");
    await setting("messages.token_template", "Your number {{token}}");
    expect(await status("token_issued", "en")).toBe("pending");
    expect((await sent("token_issued", "en")).body).toBe("Number {{token}}");
  });
});
