/**
 * The Model Context Protocol over Streamable HTTP, stateless, JSON responses (LBIT v6.1
 * §22.1). Pure: the route hands in the parsed body and a tool runner. Only what a tool
 * server needs: initialize, ping, tools/list, tools/call; notifications are accepted.
 */

export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
export const LATEST_VERSION = PROTOCOL_VERSIONS[0];

export interface ToolDescriptor {
  name: string; title: string; description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: false };
}

export interface ToolResult { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean }

export interface Server {
  name: string; version: string; instructions: string;
  listTools: () => Promise<ToolDescriptor[]>;
  callTool: (name: string, args: Record<string, unknown>) => Promise<ToolResult>;
}

type Id = string | number | null;
interface Request { jsonrpc: "2.0"; id?: Id; method: string; params?: Record<string, unknown> }
export type Reply = { jsonrpc: "2.0"; id: Id; result: unknown } | { jsonrpc: "2.0"; id: Id; error: { code: number; message: string } };

export const negotiate = (asked: unknown): string =>
  typeof asked === "string" && (PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : LATEST_VERSION;

const isRequest = (m: unknown): m is Request =>
  !!m && typeof m === "object" && (m as Request).jsonrpc === "2.0" && typeof (m as Request).method === "string";

const error = (id: Id, code: number, message: string): Reply => ({ jsonrpc: "2.0", id, error: { code, message } });

/** Answers one message; null for a notification (no reply). */
export async function handleMessage(server: Server, m: unknown): Promise<Reply | null> {
  if (!isRequest(m)) return error(null, -32600, "Invalid request");
  const id = m.id ?? null;
  if (m.id === undefined) return null; // notifications/initialized, notifications/cancelled, ...
  switch (m.method) {
    case "initialize":
      return {
        jsonrpc: "2.0", id, result: {
          protocolVersion: negotiate(m.params?.protocolVersion),
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: server.name, version: server.version },
          instructions: server.instructions,
        },
      };
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: await server.listTools() } };
    case "tools/call": {
      const name = m.params?.name;
      const args = m.params?.arguments ?? {};
      if (typeof name !== "string" || typeof args !== "object" || args === null || Array.isArray(args)) return error(id, -32602, "Invalid params");
      const tools = await server.listTools();
      if (!tools.some((t) => t.name === name)) return error(id, -32602, `Unknown tool: ${name}`);
      return { jsonrpc: "2.0", id, result: await server.callTool(name, args as Record<string, unknown>) };
    }
    default:
      return error(id, -32601, "Method not found");
  }
}

/** One body may hold one message or (older clients) a batch. */
export async function handleBody(server: Server, body: unknown): Promise<Reply | Reply[] | null> {
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handleMessage(server, m)))).filter((r): r is Reply => r !== null);
    return out.length ? out : null;
  }
  return handleMessage(server, body);
}

export const textResult = (text: string, data?: Record<string, unknown>, isError = false): ToolResult => ({
  content: [{ type: "text", text }], ...(data ? { structuredContent: data } : {}), ...(isError ? { isError: true } : {}),
});
