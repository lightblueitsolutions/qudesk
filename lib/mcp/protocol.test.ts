import { describe, expect, it } from "vitest";
import { handleBody, negotiate, textResult, type Server } from "./protocol";
import { scrubForAi } from "./scrub";

const server: Server = {
  name: "QuDesk", version: "1", instructions: "hi",
  listTools: async () => [{ name: "today_summary", title: "Today", description: "d", inputSchema: { type: "object" },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } }],
  callTool: async (name) => textResult(`ran ${name}`),
};

describe("MCP protocol", () => {
  it("negotiates a version it speaks", () => {
    expect(negotiate("2025-06-18")).toBe("2025-06-18");
    expect(negotiate("1999-01-01")).toBe("2025-11-25");
  });
  it("initializes, lists and calls tools", async () => {
    const init = await handleBody(server, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } });
    expect(init).toMatchObject({ id: 1, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "QuDesk" } } });
    expect(await handleBody(server, { jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    const list = await handleBody(server, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect(list).toMatchObject({ result: { tools: [{ name: "today_summary" }] } });
    const call = await handleBody(server, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "today_summary", arguments: {} } });
    expect(call).toMatchObject({ result: { content: [{ type: "text", text: "ran today_summary" }] } });
  });
  it("refuses unknown tools and methods with JSON-RPC errors", async () => {
    expect(await handleBody(server, { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "drop_everything" } })).toMatchObject({ error: { code: -32602 } });
    expect(await handleBody(server, { jsonrpc: "2.0", id: 5, method: "resources/list" })).toMatchObject({ error: { code: -32601 } });
    expect(await handleBody(server, { hello: 1 })).toMatchObject({ error: { code: -32600 } });
  });
  it("answers a batch", async () => {
    const r = await handleBody(server, [{ jsonrpc: "2.0", id: 1, method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" }]);
    expect(r).toEqual([{ jsonrpc: "2.0", id: 1, result: {} }]);
  });
});

describe("tool output scrub", () => {
  it("drops visitor names and phones like an export", () => {
    const out = scrubForAi({ bookings: [{ reference: "B-12", person_name: "Arjun", phone: "+91 98765 43210", provider_name: "Leena", note: "+919876543210" }] });
    expect(out).toEqual({ bookings: [{ reference: "B-12", provider_name: "Leena", note: "[removed]" }] });
  });
});
