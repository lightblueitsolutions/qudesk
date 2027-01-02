import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { msg91Adapter, whatsappCloudAdapter } from "./adapter";
import { composeMessage, type OutboxRow } from "./compose";
import { keyHint, openKeys, sealKeys } from "./crypto";
import { PROVIDED_MESSAGES, templateFields } from "./templates";

const row = (over: Partial<OutboxRow> = {}): OutboxRow => ({
  id: "o1", attempt: 1, entity_id: "e1", kind: "places_away", channel: "sms", language: "en", to: "+919876543210",
  values: { organisation: "Demo", location: "Main", token: "L-24", position: "3", time_zone: "Asia/Kolkata" },
  body: null, provider_template_id: "flow-1", labels: { organisation: null, location: null }, ...over,
});

describe("message composition", () => {
  it("fills the provided text with the tenant's words and lists variables in order", () => {
    const m = composeMessage(row());
    expect(m.text).toBe("Demo, Main: token L-24, you are 3 places away. Please stay close.");
    expect(m.variables).toEqual(["Demo", "Main", "L-24", "3"]);
    expect(m.templateId).toBe("flow-1");
  });
  it("uses the tenant's word and the tenant's own text", () => {
    const m = composeMessage(row({ labels: { organisation: { token: { singular: "Ticket", plural: "Tickets" } }, location: null } }));
    expect(m.text).toMatch(/ticket L-24/);
    expect(composeMessage(row({ body: "{{token}} is {{position}} away" })).variables).toEqual(["L-24", "3"]);
  });
  it("formats dates and arrival times in the branch zone", () => {
    const m = composeMessage(row({ kind: "booking_confirmation", values: { reference: "BK-1", organisation: "Demo", location: "Main", date: "2026-12-07",
      bracket: "2026-12-07T03:30:00Z", provider: "Leena", time_zone: "Asia/Kolkata" } }));
    expect(m.text).toContain("Mon, 07 Dec, 9:00 AM");
    // A booking is for a shift (D-0380). A plain hyphen: a long dash would make the SMS cost double.
    const span = composeMessage(row({ kind: "booking_confirmation", values: { reference: "BK-1", organisation: "Demo", location: "Main", date: "2026-12-07",
      bracket: "2026-12-07T03:30:00Z", bracket_end: "2026-12-07T07:30:00Z", provider: "Leena", time_zone: "Asia/Kolkata" } }));
    expect(span.text).toContain("Mon, 07 Dec, 9:00 AM - 1:00 PM");
  });
  it("has a provided text for every kind in both languages", () => {
    for (const k of Object.values(PROVIDED_MESSAGES)) for (const v of Object.values(k)) expect(v.length).toBeGreaterThan(10);
    expect(templateFields("{{a}} {{b}} {{a}}")).toEqual(["a", "b"]);
  });
});

it("a booking after midnight names the day it really is, not the business day (D-0310)", () => {
  const m = composeMessage(row({ kind: "booking_confirmation", values: { reference: "T-1", organisation: "O", location: "L", date: "2027-03-12", bracket: "2027-03-12T19:00:00Z", provider: "Leena", time_zone: "Asia/Kolkata" } }));
  expect(m.text).toContain("Sat, 13 Mar");
  expect(m.text).toContain("12:30 AM");
});

describe("provider keys", () => {
  const k = randomBytes(32);
  it("round-trips sealed keys and rejects tampering", () => {
    const sealed = sealKeys({ authkey: "secret-123" }, k);
    expect(sealed).not.toContain("secret");
    expect(openKeys(sealed, k)).toEqual({ authkey: "secret-123" });
    const parts = sealed.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => openKeys(parts.join("."), k)).toThrow();
    expect(() => openKeys(sealed, randomBytes(32))).toThrow();
  });
  it("shows only the last four characters", () => expect(keyHint("abcdefgh1234")).toBe("••••1234"));
});

describe("an answer that never came", () => {
  const msg = { to: "+919876543210", text: "x", templateId: "t1", templateLanguage: null, variables: ["A"], language: "en" as const };
  const lost = Object.assign(new Error("The operation timed out"), { name: "TimeoutError" });
  const refused = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  const both = async (f: () => Promise<Response>, over: object = {}) => [
    await msg91Adapter({ authkey: "k" }, "QUDESK", f as unknown as typeof fetch).send({ ...msg, ...over }),
    await whatsappCloudAdapter({ access_token: "a", phone_number_id: "123" }, f as unknown as typeof fetch).send({ ...msg, ...over })];
  it("is not sent again, because it may have arrived", async () => {
    const no = [{ ok: false, error: "msg91_no_answer", retry: false }, { ok: false, error: "whatsapp_no_answer", retry: false }];
    expect(await both(async () => { throw lost; })).toEqual(no);
    expect(await both(async () => { throw new TypeError("terminated"); })).toEqual(no);
    for (const status of [502, 504, 520, 524]) expect(await both(async () => new Response("", { status })), String(status)).toEqual(no);
    expect(await both(async () => new Response("<cut", { status: 200 })), "yes, but the rest was lost").toEqual(no);
  });
  it("is sent again when it never left, and a code always is: a second copy does no harm", async () => {
    expect(await both(async () => { throw refused; })).toMatchObject([{ error: "msg91_network", retry: true }, { error: "whatsapp_network", retry: true }]);
    expect(await both(async () => { throw lost; }, { code: "123456" })).toMatchObject([{ retry: true }, { retry: true }]);
  });
});

describe("adapters", () => {
  const msg = { to: "+919876543210", text: "x", templateId: "t1", templateLanguage: null, variables: ["A", "B"], language: "en" as const };
  it("MSG91 sends a flow with VAR1..n and digits-only mobiles", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ type: "success", message: "id-1" }), { status: 200 }));
    const r = await msg91Adapter({ authkey: "k" }, "QUDESK", f as unknown as typeof fetch).send(msg);
    expect(r).toEqual({ ok: true, id: "id-1" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://control.msg91.com/api/v5/flow/");
    expect(JSON.parse(String(init.body))).toMatchObject({ flow_id: "t1", sender: "QUDESK", recipients: [{ mobiles: "919876543210", VAR1: "A", VAR2: "B" }] });
  });
  it("WhatsApp asks for the template in the language it was approved in", async () => {
    const asked = async (over: object) => {
      const f = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), { status: 200 }));
      await whatsappCloudAdapter({ access_token: "a", phone_number_id: "123" }, f as unknown as typeof fetch).send({ ...msg, ...over });
      return JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body)).template.language.code;
    };
    expect(await asked({ templateLanguage: "en_US" })).toBe("en_US");
    expect(await asked({})).toBe("en");
    expect(await asked({ language: "ml" })).toBe("ml");
    expect(composeMessage(row({ provider_language: "en_GB" })).templateLanguage).toBe("en_GB");
  });
  it("WhatsApp: too many messages at once and a pause at Meta are tried again, a number without WhatsApp is not", async () => {
    const say = async (status: number, code: number) => {
      const f = vi.fn(async () => new Response(JSON.stringify({ error: { code, message: "text with a number 919876543210" } }), { status }));
      return whatsappCloudAdapter({ access_token: "a", phone_number_id: "123" }, f as unknown as typeof fetch).send(msg);
    };
    expect(await say(400, 131056)).toEqual({ ok: false, error: "whatsapp_131056", retry: true });
    expect(await say(400, 80007)).toMatchObject({ retry: true });
    expect(await say(400, 131026)).toEqual({ ok: false, error: "whatsapp_131026", retry: false });
    expect(await say(404, 132001)).toEqual({ ok: false, error: "whatsapp_132001", retry: false });
  });
  it("WhatsApp sends a template with body parameters; 5xx is retried, 4xx is not", async () => {
    const ok = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), { status: 200 }));
    expect(await whatsappCloudAdapter({ access_token: "a", phone_number_id: "123" }, ok as unknown as typeof fetch).send(msg)).toEqual({ ok: true, id: "wamid.1" });
    const body = JSON.parse(String((ok.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.template.components[0].parameters).toEqual([{ type: "text", text: "A" }, { type: "text", text: "B" }]);
    // A code goes with the button that copies it: Meta takes a template for codes in no other form.
    await whatsappCloudAdapter({ access_token: "a", phone_number_id: "123" }, ok as unknown as typeof fetch).send({ ...msg, code: "482913" });
    expect(JSON.parse((ok.mock.calls.at(-1) as unknown as [string, { body: string }])[1].body).template.components).toEqual([
      { type: "body", parameters: [{ type: "text", text: "482913" }] },
      { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "482913" }] }]);
    const bad = vi.fn(async () => new Response("{}", { status: 400 }));
    expect(await whatsappCloudAdapter({ access_token: "a", phone_number_id: "123" }, bad as unknown as typeof fetch).send(msg)).toMatchObject({ ok: false, retry: false });
    const down = vi.fn(async () => new Response("{}", { status: 503 }));
    expect(await whatsappCloudAdapter({ access_token: "a", phone_number_id: "123" }, down as unknown as typeof fetch).send(msg)).toMatchObject({ ok: false, retry: true });
  });
});
