/** v6.1 §11.4 (D-0204): a message text may use only its message's own {{fields}}. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ALLOWED_FIELDS, MESSAGE_KINDS } from "@/lib/messaging/templates";
import { as, cid, closeDb, db, errorOf, makeOrg, type Org } from "./helpers";

let org: Org;

const save = (kind: string, body: string | null) =>
  as(org.adminId, (c) => c.query(`select public.save_message_template($1, null, $2, 'en', $3, null)`, [cid(), kind, body]));
const setting = (key: string, value: string) =>
  as(org.adminId, (c) => c.query(`select public.set_setting($1, 'organisation', null, $2, to_jsonb($3::text))`, [cid(), key, value]));

beforeAll(async () => {
  org = await makeOrg("tplfields");
});
afterAll(closeDb);

describe("template fields", () => {
  it("lists the same fields as the app for every message", async () => {
    for (const k of MESSAGE_KINDS) {
      const r = await (await db()).query(`select private.template_allowed_fields($1) f`, [k]);
      expect([...r.rows[0].f].sort(), k).toEqual([...ALLOWED_FIELDS[k]].sort());
    }
  });

  it("saves a text that uses its own fields, or none", async () => {
    expect(await errorOf(save("places_away", "{{token}}: {{position}} to go at {{location}}"))).toBe("no error");
    expect(await errorOf(save("places_away", "Please come back soon"))).toBe("no error");
    expect(await errorOf(save("places_away", null))).toBe("no error");
  });

  it("refuses a field the message does not carry", async () => {
    expect(await errorOf(save("link_code", "{{code}} for {{token}}"))).toBe("template_unknown_field");
    expect(await errorOf(save("token_issued", "{{tokn}}"))).toBe("template_unknown_field");
  });

  it("checks the booking and token text settings the same way", async () => {
    expect(await errorOf(setting("messages.token_template", "Your number {{token}}"))).toBe("no error");
    expect(await errorOf(setting("messages.token_template", "provided"))).toBe("no error");
    expect(await errorOf(setting("messages.token_template", "{{token}} with {{provider}}"))).toBe("template_unknown_field");
    expect(await errorOf(setting("messages.booking_reference_template", "{{reference}} with {{provider}} on {{date}}"))).toBe("no error");
  });
});
