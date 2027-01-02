/**
 * The Model Context Protocol over Streamable HTTP, stateless, JSON answers (v8.1 §22.1, D-0423). Pure: the route hands in
 * the parsed body, three headers and a tool runner. Only what a tool server needs.
 *
 * Two generations are spoken. Apps up to version 2025-11-25 open with `initialize`. From 2026-07-28 there is no opening:
 * each message names its version, in a header and in `_meta`, and `server/discover` says what the server can do.
 */

export const MODERN_VERSION = "2026-07-28";
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
export const LATEST_VERSION = PROTOCOL_VERSIONS[0];
/** Only older apps may send several messages in one request, and never more than this. */
export const MAX_BATCH = 20;
/** How long an app may keep the list of tools. It is the same for one person until their words change. */
const KEEP_MS = 300_000;

const META = "io.modelcontextprotocol/";
const CODE = { invalidRequest: -32600, noMethod: -32601, invalidParams: -32602, headerMismatch: -32020, version: -32022, tooMany: 429 } as const;

export interface ToolDescriptor {
  name: string; title: string; description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: false };
}

export interface ToolResult { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean }

export interface Server {
  name: string; version: string; instructions: string;
  /** Counts one message against the limits. Text when there were too many; it is shown as it is. */
  begin: () => Promise<string | null>;
  listTools: () => Promise<ToolDescriptor[]>;
  callTool: (name: string, args: Record<string, unknown>) => Promise<ToolResult>;
}

/** The headers that count: MCP-Protocol-Version, Mcp-Method and Mcp-Name. */
export interface McpHeaders { version?: string | null; method?: string | null; name?: string | null }

type Id = string | number | null;
interface Request { jsonrpc: "2.0"; id?: Id; method: string; params?: Record<string, unknown> }
export type Reply = { jsonrpc: "2.0"; id: Id; result: unknown } | { jsonrpc: "2.0"; id: Id; error: { code: number; message: string; data?: unknown } };
/** `body` is null for a notification: accepted, nothing to say. */
export interface Answer { status: number; body: Reply | Reply[] | null }

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isRequest = (m: unknown): m is Request =>
  isObject(m) && m.jsonrpc === "2.0" && typeof m.method === "string" && (m.params === undefined || isObject(m.params))
  && (m.id === undefined || typeof m.id === "string" || Number.isInteger(m.id));

const error = (id: Id, code: number, message: string, data?: unknown): Reply =>
  ({ jsonrpc: "2.0", id, error: { code, message, ...(data === undefined ? {} : { data }) } });

export const negotiate = (asked: unknown): string =>
  typeof asked === "string" && (PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : LATEST_VERSION;

const SUPPORTED = [MODERN_VERSION, ...PROTOCOL_VERSIONS];
const wrongVersion = (id: Id, requested: unknown) =>
  error(id, CODE.version, "Unsupported protocol version", { supported: SUPPORTED, requested });

/** A header value that is not plain text comes as `=?base64?...?=`. */
function plain(v: string | null | undefined): string | null {
  const coded = /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(v ?? "")?.[1];
  return coded === undefined ? v ?? null : Buffer.from(coded, "base64").toString("utf8");
}

/** What both generations share. */
async function answer(server: Server, m: Request, id: Id): Promise<Reply> {
  const tooMany = await server.begin();
  if (m.method === "tools/list") {
    return tooMany ? error(id, CODE.tooMany, tooMany) : { jsonrpc: "2.0", id, result: { tools: await server.listTools() } };
  }
  if (m.method === "tools/call") {
    const name = m.params?.name;
    const args = m.params?.arguments ?? {};
    if (typeof name !== "string" || !isObject(args)) return error(id, CODE.invalidParams, "Invalid params");
    if (!(await server.listTools()).some((t) => t.name === name)) return error(id, CODE.invalidParams, "Unknown tool");
    return { jsonrpc: "2.0", id, result: tooMany ? textResult(tooMany, undefined, true) : await server.callTool(name, args) };
  }
  return tooMany ? error(id, CODE.tooMany, tooMany) : error(id, CODE.noMethod, "Method not found");
}

/** Up to 2025-11-25. Null for a notification. */
async function older(server: Server, m: unknown): Promise<Reply | null> {
  if (!isRequest(m)) return error(null, CODE.invalidRequest, "Invalid request");
  if (m.id === undefined) return null; // notifications/initialized, notifications/cancelled, ...
  const id = m.id;
  if (m.method === "ping") return { jsonrpc: "2.0", id, result: {} }; // gone since 2026-07-28
  if (m.method !== "initialize") return answer(server, m, id);
  const tooMany = await server.begin();
  if (tooMany) return error(id, CODE.tooMany, tooMany);
  return {
    jsonrpc: "2.0", id, result: {
      protocolVersion: negotiate(m.params?.protocolVersion),
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: server.name, version: server.version },
      instructions: server.instructions,
    },
  };
}

/** From 2026-07-28. */
async function newer(server: Server, m: Request, h: McpHeaders): Promise<Answer> {
  if (m.id === undefined) return { status: 202, body: null };
  const id = m.id;
  const meta = isObject(m.params?._meta) ? m.params._meta : {};
  const version = meta[`${META}protocolVersion`];
  if (typeof version !== "string") return { status: 400, body: error(id, CODE.invalidParams, `Missing ${META}protocolVersion in _meta`) };
  if (h.version !== version || plain(h.method) !== m.method || (m.method === "tools/call" && plain(h.name) !== m.params?.name)) {
    return { status: 400, body: error(id, CODE.headerMismatch, "The headers and the message do not match") };
  }
  if (version !== MODERN_VERSION) return { status: 400, body: wrongVersion(id, version) };
  if (!isObject(meta[`${META}clientCapabilities`])) return { status: 400, body: error(id, CODE.invalidParams, `Missing ${META}clientCapabilities in _meta`) };

  let reply: Reply;
  if (m.method === "server/discover") {
    const tooMany = await server.begin();
    reply = tooMany ? error(id, CODE.tooMany, tooMany) : { jsonrpc: "2.0", id, result: {
      supportedVersions: SUPPORTED, capabilities: { tools: {} }, instructions: server.instructions, ttlMs: KEEP_MS, cacheScope: "private",
    } };
  } else reply = await answer(server, m, id);

  if ("error" in reply) return { status: statusOf(reply) ?? (reply.error.code === CODE.noMethod ? 404 : 400), body: reply };
  const keep = m.method === "tools/list" ? { ttlMs: KEEP_MS, cacheScope: "private" } : {};
  return { status: 200, body: { ...reply, result: {
    resultType: "complete", ...(reply.result as object), ...keep, _meta: { [`${META}serverInfo`]: { name: server.name, version: server.version } },
  } } };
}

const statusOf = (r: Reply | null) => (r && "error" in r && r.error.code === CODE.tooMany ? 429 : undefined);

/** Answers one request of an AI app: one message, or from older apps a few. */
export async function handleMcp(server: Server, body: unknown, h: McpHeaders = {}): Promise<Answer> {
  const olderHeader = !h.version || (PROTOCOL_VERSIONS as readonly string[]).includes(h.version);
  if (Array.isArray(body)) {
    if (!olderHeader || !body.length || body.length > MAX_BATCH) {
      return { status: 400, body: error(null, CODE.invalidRequest, olderHeader ? `Send 1 to ${MAX_BATCH} messages at a time` : "Send one message at a time") };
    }
    const out: Reply[] = [];
    for (const m of body) { // one after the other: the second may depend on the first
      const r = await older(server, m);
      if (r) out.push(r);
    }
    return out.length ? { status: 200, body: out } : { status: 202, body: null };
  }
  const named = isRequest(body) && isObject(body.params?._meta) && `${META}protocolVersion` in body.params._meta;
  if (isRequest(body) && (named || h.version === MODERN_VERSION)) return newer(server, body, h);
  if (!olderHeader) {
    return { status: 400, body: h.version === MODERN_VERSION ? error(null, CODE.invalidRequest, "Invalid request") : wrongVersion(isRequest(body) ? body.id ?? null : null, h.version) };
  }
  const r = await older(server, body);
  return r ? { status: statusOf(r) ?? 200, body: r } : { status: 202, body: null };
}

export const textResult = (text: string, data?: Record<string, unknown>, isError = false): ToolResult => ({
  content: [{ type: "text", text }], ...(data ? { structuredContent: data } : {}), ...(isError ? { isError: true } : {}),
});
