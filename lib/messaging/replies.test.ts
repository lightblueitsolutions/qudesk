import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { handleReply, inboundSecret, isStop, type ReplyDeps } from "./replies";

const KEY = Buffer.alloc(32, 7);
const ID = "3f0e6a52-1111-4222-8333-444455556666";
const SECRET = inboundSecret(ID, KEY);
const address = `${ID}.${SECRET}`;
const APP_SECRET = "app-secret";

function world(connection: Awaited<ReturnType<ReplyDeps["connection"]>>) {
  const heard: string[][] = [];
  const deps: ReplyDeps = { key: KEY, connection: async (id) => (id === ID ? connection : null), heard: async (_id, stops) => { heard.push(stops); return true; } };
  return { deps, heard };
}
const post = (body: string, headers: Record<string, string> = {}) => new Request("https://app.example.test/x", { method: "POST", body, headers });
const sms = { provider: "msg91", keys: { authkey: "k" } };
const meta = { provider: "whatsapp_cloud", keys: { access_token: "t", phone_number_id: "123", app_secret: APP_SECRET } };
const signed = (body: string, secret = APP_SECRET) => post(body, { "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}` });
const wa = (messages: object[], phoneId = "123") => JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: phoneId }, messages } }] }] });

describe("what counts as STOP", () => {
  it.each(["STOP", "stop", " Stop. ", "Stop!", "STOP ALL", "please stop", "Stop messages", "stop sending messages please", "UNSUBSCRIBE", "നിർത്തുക", "നിര്‍ത്തുക", "Stop\n"])("%j does", (text) => expect(isStop(text)).toBe(true));
  it.each(["", "ok", "I will stop by at 5", "don't stop", "bus stop", "Cancel my booking", "stopping", "non-stop", "Can you stop at gate 2"])("%j does not", (text) => expect(isStop(text)).toBe(false));
});

describe("a reply by SMS", () => {
  it("is read in the shapes providers use: a form, JSON or the address line", async () => {
    const w = world(sms);
    const form = new URLSearchParams({ mobile: "919810000001", message: "STOP" });
    await handleReply(new Request("https://app.example.test/x", { method: "POST", body: form }), address, w.deps);
    await handleReply(post(JSON.stringify({ sender: "919810000002", content: "stop" }), { "content-type": "application/json" }), address, w.deps);
    await handleReply(new Request("https://app.example.test/x?from=9810000003&text=Stop"), address, w.deps);
    await handleReply(post(JSON.stringify([{ number: "919810000004", text: "stop" }, { number: "919810000005", text: "thanks" }])), address, w.deps);
    expect(w.heard).toEqual([["919810000001"], ["919810000002"], ["9810000003"], ["919810000004"]]);
  });
  it("another reply shows that replies arrive, and stops nothing", async () => {
    const w = world(sms);
    expect((await handleReply(new Request("https://app.example.test/x?from=9810000003&text=Thanks"), address, w.deps)).status).toBe(200);
    expect(w.heard).toEqual([[]]);
  });
  it("a visit without a reply in it proves nothing", async () => {
    const w = world(sms);
    expect((await handleReply(new Request("https://app.example.test/x"), address, w.deps)).status).toBe(400);
    expect(w.heard).toEqual([]);
  });
  it("only at the secret address", async () => {
    const w = world(sms);
    for (const bad of [ID, `${ID}.`, `${ID}.${"a".repeat(43)}`, `${ID.replace("3", "4")}.${SECRET}`, "x", `${ID}.${SECRET}x`]) {
      expect((await handleReply(new Request("https://app.example.test/x?from=9810000003&text=Stop"), bad, w.deps)).status).toBe(404);
    }
    expect(w.heard).toEqual([]);
  });
});

describe("a reply by WhatsApp", () => {
  it("answers Meta's question when the address is saved, and only with the right word", async () => {
    const w = world(meta);
    const ask = (token: string) => handleReply(new Request(`https://app.example.test/x?hub.mode=subscribe&hub.challenge=1158201444&hub.verify_token=${token}`), address, w.deps);
    const yes = await ask(SECRET);
    expect([yes.status, await yes.text()]).toEqual([200, "1158201444"]);
    expect((await ask("wrong")).status).toBe(403);
    expect(w.heard).toEqual([]);
  });
  it("STOP as a text or as a pressed button counts; other words show that replies arrive", async () => {
    const w = world(meta);
    const body = wa([{ from: "919810000001", type: "text", text: { body: "Stop" } }, { from: "919810000002", type: "button", button: { text: "STOP" } },
      { from: "919810000003", type: "interactive", interactive: { button_reply: { title: "Stop messages" } } }, { from: "919810000004", type: "text", text: { body: "hello" } }]);
    expect((await handleReply(signed(body), address, w.deps)).status).toBe(200);
    expect(w.heard).toEqual([["919810000001", "919810000002", "919810000003"]]);
  });
  it("not without Meta's signature, not with a wrong one, and not for another number of the same account", async () => {
    const w = world(meta);
    const body = wa([{ from: "919810000001", type: "text", text: { body: "Stop" } }]);
    expect((await handleReply(post(body), address, w.deps)).status).toBe(403);
    expect((await handleReply(signed(body, "other"), address, w.deps)).status).toBe(403);
    expect((await handleReply(signed(wa([{ from: "919810000001", type: "text", text: { body: "Stop" } }], "999")), address, w.deps)).status).toBe(200);
    expect(w.heard).toEqual([]);
  });
  it("without the app secret nothing is believed", async () => {
    const w = world({ provider: "whatsapp_cloud", keys: { access_token: "t", phone_number_id: "123" } });
    const body = wa([{ from: "919810000001", type: "text", text: { body: "Stop" } }]);
    expect((await handleReply(signed(body, ""), address, w.deps)).status).toBe(403);
    expect(w.heard).toEqual([]);
  });
  it("news about our own messages is not a reply", async () => {
    const w = world(meta);
    const body = JSON.stringify({ entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "123" }, statuses: [{ id: "wamid.1", status: "delivered" }] } }] }] });
    expect((await handleReply(signed(body), address, w.deps)).status).toBe(200);
    expect(w.heard).toEqual([]);
  });
  it("asks Meta to try again when the database did not hear it", async () => {
    const w = world(meta);
    w.deps.heard = async () => false;
    expect((await handleReply(signed(wa([{ from: "919810000001", type: "text", text: { body: "Stop" } }])), address, w.deps)).status).toBe(503);
  });
  it("a body that cannot be read is refused", async () => {
    const w = world(meta);
    expect((await handleReply(signed("{not json"), address, w.deps)).status).toBe(400);
    expect((await handleReply(signed(JSON.stringify({ entry: "x" })), address, w.deps)).status).toBe(200);
  });
});
