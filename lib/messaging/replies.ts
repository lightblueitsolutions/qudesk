import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Replies of visitors (03 §14, D-0443). QuDesk reads one thing in them: STOP. The words themselves are
 * never kept or logged. Every connection has its own secret address, which its owner gives to the SMS
 * or WhatsApp provider. Meta also signs each delivery with the app secret; without that signature a
 * WhatsApp reply is not believed.
 */

export interface ReplyDeps {
  /** The 32 bytes of MESSAGING_KEYS_SECRET, from which each address gets its secret part. */
  key: Buffer;
  connection: (id: string) => Promise<{ provider: string; keys: Record<string, string> } | null>;
  /** The numbers that said STOP. An empty list still shows that replies arrive. False: not heard. */
  heard: (id: string, stops: string[]) => Promise<boolean>;
}

const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Meta sends at most 3 MB. */
const MOST = 4_000_000;

export const inboundSecret = (id: string, key: Buffer) => createHmac("sha256", key).update(`inbound:${id}`).digest("base64url");
export const inboundAddress = (id: string, key: Buffer) => `${id}.${inboundSecret(id, key)}`;

const same = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};

const MORE = "(?: (?:all|now|please|it|this|these|sending|me|messages?|msgs?|sms|whatsapp|texts?))*";
const STOP = new RegExp(`^(?:please )?(?:stop|unsubscribe|നിർത്തുക|നിർത്തൂ|നിര്ത്തുക|നിര്ത്തൂ)${MORE}$`, "u");

/** STOP, alone or with a word or two around it. "I will stop by at 5" is not one. */
export function isStop(text: string): boolean {
  // Two ways to write the same Malayalam letter: with a joiner, and as one sign.
  const plain = text.normalize("NFC").replace(/ര്\u200d/gu, "ർ").toLowerCase().replace(/[^\p{L}\p{M}\p{N}'-]+/gu, " ").trim();
  return STOP.test(plain);
}

const say = (status: number, text = "") => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function handleReply(request: Request, address: string, d: ReplyDeps): Promise<Response> {
  const [id = "", secret = "", ...rest] = address.split(".");
  if (rest.length || !ID.test(id) || !same(secret, inboundSecret(id, d.key))) return say(404);
  const connection = await d.connection(id);
  if (!connection) return say(404);
  const query = new URL(request.url).searchParams;
  const body = request.method === "POST" ? await request.text() : "";
  if (body.length > MOST) return say(413);

  let replies: Reply[] | null;
  if (connection.provider === "whatsapp_cloud") {
    if (request.method === "GET") {
      const asked = query.get("hub.mode") === "subscribe" && same(query.get("hub.verify_token") ?? "", secret);
      return asked ? say(200, (query.get("hub.challenge") ?? "").slice(0, 200)) : say(403);
    }
    const appSecret = connection.keys.app_secret;
    const given = request.headers.get("x-hub-signature-256") ?? "";
    if (!appSecret || !same(given, `sha256=${createHmac("sha256", appSecret).update(body).digest("hex")}`)) return say(403);
    replies = fromMeta(body, (connection.keys.phone_number_id ?? "").replace(/\D/g, ""));
    // A delivery without a reply for this number, such as the news that our own message arrived.
    if (replies?.length === 0) return say(200);
  } else {
    replies = fromSms(query, body);
    if (replies?.length === 0) return say(400);
  }
  if (!replies) return say(400);
  const stops = [...new Set(replies.filter((r) => isStop(r.text)).map((r) => r.from))];
  return (await d.heard(id, stops)) ? say(200) : say(503);
}

interface Reply { from: string; text: string }
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

function fromMeta(body: string, phoneNumberId: string): Reply[] | null {
  let json: unknown;
  try { json = JSON.parse(body); } catch { return null; }
  return list(obj(json).entry).flatMap((e) => list(obj(e).changes)).flatMap((c) => {
    const value = obj(obj(c).value);
    if (!phoneNumberId || str(obj(value.metadata).phone_number_id) !== phoneNumberId) return [];
    return list(value.messages).map((m) => {
      const x = obj(m);
      const pressed = obj(x.interactive);
      return { from: str(x.from), text: str(obj(x.text).body) || str(obj(x.button).text) || str(obj(pressed.button_reply).title) || str(obj(pressed.list_reply).title) };
    }).filter((r) => r.from);
  });
}

/** SMS companies agree on no names. These are the ones in use for "from" and "text". */
const FROM = ["from", "sender", "mobile", "mobiles", "number", "msisdn", "customernumber", "mobile_number"];
const TEXT = ["text", "message", "content", "body", "msg", "sms"];

function fromSms(query: URLSearchParams, body: string): Reply[] {
  const records: Record<string, unknown>[] = [Object.fromEntries(query)];
  if (body.trim()) {
    try {
      const json: unknown = JSON.parse(body);
      records.push(...(Array.isArray(json) ? json.map(obj) : [obj(json)]));
    } catch {
      records.push(Object.fromEntries(new URLSearchParams(body)));
    }
  }
  return records.slice(0, 2000).flatMap((r) => {
    const low = Object.fromEntries(Object.entries(r).map(([k, v]) => [k.toLowerCase(), str(v)]));
    const from = FROM.map((k) => low[k]).find(Boolean);
    const text = TEXT.map((k) => low[k]).find(Boolean);
    return from && text ? [{ from, text }] : [];
  });
}
