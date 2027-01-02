import { describe, expect, it } from "vitest";
import { handleMcp, MAX_BATCH, MODERN_VERSION, negotiate, textResult, type McpHeaders, type Server } from "./protocol";
import { scrubForAi } from "./scrub";

let asked = 0;
const make = (over: Partial<Server> = {}): Server => ({
  name: "QuDesk", version: "1", instructions: "hi",
  begin: async () => { asked++; return null; },
  listTools: async () => [{ name: "today_summary", title: "Today", description: "d", inputSchema: { type: "object" },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } }],
  callTool: async (name) => textResult(`ran ${name}`),
  ...over,
});
const server = make();
const busy = make({ begin: async () => "Too many. Wait a moment.", callTool: async () => { throw new Error("must not run"); } });
const msg = (method: string, params?: Record<string, unknown>, id: number | undefined = 1) => ({ jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, ...(params ? { params } : {}) });

describe("apps up to version 2025-11-25", () => {
  it("negotiates a version it speaks", () => {
    expect(negotiate("2025-06-18")).toBe("2025-06-18");
    expect(negotiate("1999-01-01")).toBe("2025-11-25");
  });
  it("opens, lists and calls tools", async () => {
    const init = await handleMcp(server, msg("initialize", { protocolVersion: "2025-03-26" }));
    expect(init).toMatchObject({ status: 200, body: { id: 1, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "QuDesk" } } } });
    expect(await handleMcp(server, { jsonrpc: "2.0", method: "notifications/initialized" }, { version: "2025-03-26" })).toEqual({ status: 202, body: null });
    const list = await handleMcp(server, msg("tools/list"), { version: "2025-11-25" });
    expect(list).toMatchObject({ status: 200, body: { result: { tools: [{ name: "today_summary" }] } } });
    expect((list.body as { result: object }).result).not.toHaveProperty("resultType");
    const call = await handleMcp(server, msg("tools/call", { name: "today_summary", arguments: {} }));
    expect(call).toMatchObject({ status: 200, body: { result: { content: [{ type: "text", text: "ran today_summary" }] } } });
  });
  it("refuses unknown tools, methods, shapes and versions", async () => {
    expect(await handleMcp(server, msg("tools/call", { name: "drop_everything" }))).toMatchObject({ body: { error: { code: -32602 } } });
    expect(await handleMcp(server, msg("resources/list"))).toMatchObject({ body: { error: { code: -32601 } } });
    for (const m of [{ hello: 1 }, { ...msg("ping"), id: null }, { ...msg("ping"), id: {} }, { ...msg("ping"), id: 1.5 }]) {
      expect(await handleMcp(server, m)).toMatchObject({ body: { id: null, error: { code: -32600 } } });
    }
    expect(await handleMcp(server, msg("tools/list"), { version: "1999-01-01" })).toMatchObject({ status: 400, body: { error: { code: -32022 } } });
  });
  it("answers a batch in its order, and not more than it should", async () => {
    const r = await handleMcp(server, [msg("ping"), { jsonrpc: "2.0", method: "notifications/initialized" }]);
    expect(r).toEqual({ status: 200, body: [{ jsonrpc: "2.0", id: 1, result: {} }] });
    asked = 0;
    const many = await handleMcp(server, Array.from({ length: MAX_BATCH + 1 }, (_, i) => msg("tools/list", undefined, i)));
    expect(many).toMatchObject({ status: 400, body: { error: { code: -32600 } } });
    expect(await handleMcp(server, [])).toMatchObject({ status: 400 });
    expect(asked).toBe(0);
  });
});

describe("the limit on how often an app may ask", () => {
  it("counts every message that asks for something, not only the tools", async () => {
    asked = 0;
    for (const m of [msg("initialize"), msg("tools/list"), msg("tools/call", { name: "today_summary" }), msg("nonsense"), msg("ping")]) await handleMcp(server, m);
    expect(asked).toBe(4);
    await handleMcp(server, [msg("tools/list"), msg("tools/list", undefined, 2)]);
    expect(asked).toBe(6);
  });
  it("runs nothing and says so: to the assistant for a tool, to the app for the rest", async () => {
    expect(await handleMcp(busy, msg("tools/call", { name: "today_summary" }))).toMatchObject({ status: 200, body: { result: { isError: true, content: [{ text: "Too many. Wait a moment." }] } } });
    for (const m of ["initialize", "tools/list"]) expect(await handleMcp(busy, msg(m))).toMatchObject({ status: 429, body: { error: { code: 429 } } });
    expect(await modern("server/discover", {}, {}, busy)).toMatchObject({ status: 429 });
  });
});

const META = "io.modelcontextprotocol/";
/** One message as an app of 2026-07-28 sends it. */
function modern(method: string, params: Record<string, unknown> = {}, headers: McpHeaders = {}, s = server, meta: Record<string, unknown> = {}) {
  const _meta = { [`${META}protocolVersion`]: MODERN_VERSION, [`${META}clientCapabilities`]: {}, ...meta };
  return handleMcp(s, msg(method, { ...params, _meta }), { version: MODERN_VERSION, method, name: typeof params.name === "string" ? params.name : null, ...headers });
}

describe("apps from version 2026-07-28", () => {
  it("finds out what the server can do, lists and calls tools without an opening", async () => {
    const d = await modern("server/discover");
    expect(d).toMatchObject({ status: 200, body: { result: { resultType: "complete", capabilities: { tools: {} }, instructions: "hi", cacheScope: "private",
      _meta: { [`${META}serverInfo`]: { name: "QuDesk", version: "1" } } } } });
    expect((d.body as { result: { supportedVersions: string[] } }).result.supportedVersions).toEqual([MODERN_VERSION, "2025-11-25", "2025-06-18", "2025-03-26"]);
    expect(await modern("tools/list")).toMatchObject({ status: 200, body: { result: { resultType: "complete", tools: [{ name: "today_summary" }], ttlMs: 300_000, cacheScope: "private" } } });
    expect(await modern("tools/call", { name: "today_summary", arguments: {} })).toMatchObject({ status: 200, body: { result: { resultType: "complete", content: [{ text: "ran today_summary" }] } } });
    expect(await modern("tools/call", { name: "today_summary" }, { name: `=?base64?${Buffer.from("today_summary").toString("base64")}?=` })).toMatchObject({ status: 200 });
  });
  it("refuses a message that does not match its headers", async () => {
    for (const h of [{ version: null }, { version: "2025-11-25" }, { method: null }, { method: "tools/list" }, { name: null }, { name: "other" }]) {
      expect(await modern("tools/call", { name: "today_summary" }, h)).toMatchObject({ status: 400, body: { error: { code: -32020 } } });
    }
  });
  it("refuses a version it does not speak, and says which it does", async () => {
    const r = await modern("tools/list", {}, { version: "2099-01-01" }, server, { [`${META}protocolVersion`]: "2099-01-01" });
    expect(r).toMatchObject({ status: 400, body: { error: { code: -32022, data: { requested: "2099-01-01", supported: [MODERN_VERSION, "2025-11-25", "2025-06-18", "2025-03-26"] } } } });
  });
  it("refuses what is missing or unknown, and several messages at once", async () => {
    expect(await modern("tools/list", {}, {}, server, { [`${META}clientCapabilities`]: undefined })).toMatchObject({ status: 400, body: { error: { code: -32602 } } });
    expect(await handleMcp(server, msg("tools/list"), { version: MODERN_VERSION, method: "tools/list" })).toMatchObject({ status: 400, body: { error: { code: -32602 } } });
    expect(await modern("resources/list")).toMatchObject({ status: 404, body: { error: { code: -32601 } } });
    for (const bad of [{ ...msg("tools/list"), id: null }, { ...msg("tools/list"), params: [] }]) {
      expect(await handleMcp(server, bad, { version: MODERN_VERSION, method: "tools/list" })).toMatchObject({ status: 400, body: { id: null, error: { code: -32600 } } });
    }
    for (const gone of ["initialize", "ping"]) expect(await modern(gone)).toMatchObject({ status: 404 });
    expect(await handleMcp(server, [msg("tools/list")], { version: MODERN_VERSION })).toMatchObject({ status: 400 });
    expect(await handleMcp(server, { jsonrpc: "2.0", method: "notifications/cancelled" }, { version: MODERN_VERSION })).toEqual({ status: 202, body: null });
  });
});

describe("what an AI app may not read", () => {
  it("a visitor's name, number and everything that was typed about them", () => {
    expect(scrubForAi({ bookings: [{ reference: "B-12", person_name: "Arjun", phone: "+91 98765 43210", wa_phone: "919876543210", provider_name: "Leena",
      note: "came with a friend", cancel_reason: "moved away", template: "Hello", no_mobile: false }] }))
      .toEqual({ bookings: [{ reference: "B-12", provider_name: "Leena", no_mobile: false }] });
  });
  it("a field nobody thought of stays out by itself", () => {
    expect(scrubForAi({ second_person: "x", nickname: "x", contactText: "x", visitor_label: "x", Remarks: "x", waiting: 3 })).toEqual({ waiting: 3 });
  });
  it("a number inside another text, however it is written", () => {
    for (const n of ["9876543210", "+91 98765 43210", "98765-43210", "(0484) 123 4567", "98 76 54 32 10", "98765/43210", "98765\u201143210", "98765\u221243210", "98765\u00b743210", "98765\u200b43210", "98765_43210", "98765\u201443210", "९८७६५४३२१०"]) {
      expect(scrubForAi({ name: `Kit issue ${n}!` })).toEqual({ name: "Kit issue [removed]!" });
    }
    expect(scrubForAi({ total: 9876543210, waiting: 12 })).toEqual({ total: "[removed]", waiting: 12 });
  });
  it("dates, times, ids and references are not numbers of a person", () => {
    const keep = { from: "2026-12-27", at: "2026-12-26T20:37:19.900135+00:00", t: "2026-12-27 08:30:00+05:30", z: "2026-12-27T08:30:00.000Z",
      id: "12345678-1234-1234-1234-123456789012", reference: "BK-261226-0002", booking_reference: "1226-1000", hours: "08:00 to 12:30" };
    expect(scrubForAi(keep)).toEqual(keep);
    expect(scrubForAi({ name: "Room 26/12/2026" })).toEqual({ name: "Room 26/12/2026" });
    expect(scrubForAi({ reference: "call 98765 43210" })).toEqual({ reference: "call [removed]" });
  });
});
