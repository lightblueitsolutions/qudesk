import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { bucketStore } from "./store";

/** A small stand-in for the S3 interface: what it was asked, and answers a test can bend. */
const held = new Map<string, { bytes: Buffer; at: number }>();
let asked: { method: string; url: string; auth: string; sum: string }[] = [];
let bend: (method: string, n: number) => { status: number; body?: string; headers?: Record<string, string>; keep?: boolean } | null = () => null;
const NOW = Date.parse("2027-02-10T00:00:00Z");
const DAY = 86_400_000;

const server = http.createServer(async (req, res) => {
  const bytes = Buffer.concat(await Array.fromAsync(req as AsyncIterable<Buffer>));
  const u = new URL(req.url!, "http://x");
  asked.push({ method: req.method!, url: req.url!, auth: String(req.headers.authorization), sum: String(req.headers["x-amz-content-sha256"]) });
  const name = u.pathname.replace(/^\/copies\/?/, "");
  const other = bend(req.method!, asked.filter((a) => a.method === req.method).length);
  if (req.method === "PUT" && (!other || other.keep)) held.set(name, { bytes, at: NOW });
  if (other && (other.status !== 200 || other.body !== undefined)) return void res.writeHead(other.status, other.headers).end(other.body);
  if (req.method === "PUT") return void res.writeHead(200).end();
  if (name) {
    const one = held.get(name);
    return void (one ? res.writeHead(200, { "content-length": one.bytes.length, ...other?.headers }).end(req.method === "HEAD" ? undefined : one.bytes) : res.writeHead(404).end("<Error><Code>NoSuchKey</Code></Error>"));
  }
  // Two names a page, so that a long list is read to its end.
  const all = [...held].filter(([k]) => k.startsWith(u.searchParams.get("prefix")!)).sort();
  const from = Number(u.searchParams.get("continuation-token") ?? 0);
  res.end(`<?xml version="1.0"?><ListBucketResult><IsTruncated>${from + 2 < all.length}</IsTruncated>${all.slice(from, from + 2)
    .map(([k, v]) => `<Contents><Key>${k}</Key><LastModified>${new Date(v.at).toISOString()}</LastModified></Contents>`).join("")}<NextContinuationToken>${from + 2}</NextContinuationToken></ListBucketResult>`);
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qd-store-"));
const file = path.join(dir, "copy");
fs.writeFileSync(file, "a locked copy");
let endpoint = "";
const store = (over: Partial<Parameters<typeof bucketStore>[0]> = {}) => bucketStore({ endpoint, bucket: "copies", keyId: "id", secret: "not-a-real-one", now: () => NOW, pause: 1, ...over });

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => {
  held.clear();
  asked = [];
  bend = () => null;
});
afterAll(() => {
  server.close();
  fs.rmSync(dir, { recursive: true });
});

describe("the private bucket", () => {
  it("keeps a copy, lists a long folder to its end, and gives the copy back", async () => {
    for (const d of [5, 3, 1, 4, 2]) held.set(`daily/${d}.gpg`, { bytes: Buffer.from("x"), at: NOW });
    held.set("monthly/1.gpg", { bytes: Buffer.from("x"), at: NOW });
    await store().put("daily/6.gpg", file, 30);
    expect(await store().names("daily/")).toEqual([1, 2, 3, 4, 5, 6].map((d) => `daily/${d}.gpg`));
    const back = path.join(dir, "back");
    await store().get("daily/6.gpg", back);
    expect(fs.readFileSync(back, "utf8")).toBe("a locked copy");
    // Every question is signed, and the copy goes with the checksum of its content.
    expect(asked.every((a) => a.auth.startsWith("AWS4-HMAC-SHA256 Credential=id/"))).toBe(true);
    expect(asked[0]!.sum).toMatch(/^[0-9a-f]{64}$/);
  });

  it("takes the address with or without the bucket and a slash behind it", async () => {
    for (const e of [endpoint, `${endpoint}/`, `${endpoint}/copies`, `${endpoint}/copies/`]) await store({ endpoint: e }).put("daily/1.gpg", file, 30);
    expect(new Set(asked.filter((a) => a.method === "PUT").map((a) => a.url))).toEqual(new Set(["/copies/daily/1.gpg"]));
  });

  it("is a fault when the store keeps copies past their last day", async () => {
    held.set("daily/old.gpg", { bytes: Buffer.from("x"), at: NOW - 34 * DAY });
    await expect(store().put("daily/new.gpg", file, 30)).rejects.toThrow("keeps copies in daily/ past their last day");
    // Another folder has its own number of days.
    held.set("monthly/old.gpg", { bytes: Buffer.from("x"), at: NOW - 200 * DAY });
    await store().put("monthly/new.gpg", file, 366);
  });

  it("is a fault when the last day the store names is too late, or no day at all", async () => {
    const says = (v: string) => (bend = (m) => (m === "HEAD" ? { status: 200, headers: { "x-amz-expiration": v } } : null));
    says(`expiry-date="${new Date(NOW + 31 * DAY).toUTCString()}", rule-id="daily"`);
    await store().put("daily/1.gpg", file, 30);
    says(`expiry-date="${new Date(NOW + 90 * DAY).toUTCString()}", rule-id="daily"`);
    await expect(store().put("daily/2.gpg", file, 30)).rejects.toThrow("keeps the copy past its last day");
    says("something else");
    await expect(store().put("daily/3.gpg", file, 30)).rejects.toThrow("keeps the copy past its last day");
  });

  it("tries a short fault again, and a refusal only once", async () => {
    bend = (m, n) => (m === "PUT" && n < 3 ? { status: 503 } : null);
    await store().put("daily/1.gpg", file, 30);
    expect(asked.filter((a) => a.method === "PUT")).toHaveLength(3);
    asked = [];
    bend = () => ({ status: 403, body: "<Error><Code>AccessDenied</Code><Message>key id-123 of someone</Message></Error>" });
    const said = await store().put("daily/2.gpg", file, 30).catch((e: Error) => e.message);
    expect(said).toBe("The backup store did not take the copy (403, AccessDenied)");
    expect(asked).toHaveLength(1);
  });

  it("knows that a copy arrived although the answer was lost", async () => {
    bend = (m, n) => (m !== "PUT" ? null : n === 1 ? { status: 502, keep: true } : { status: 409, body: "<Error><Code>ObjectLockedByBucketPolicy</Code></Error>" });
    await store().put("daily/1.gpg", file, 30);
    // Without a lost answer the same refusal means that the name is taken.
    asked = [];
    bend = (m) => (m === "PUT" ? { status: 409, body: "<Error><Code>ObjectLockedByBucketPolicy</Code></Error>" } : null);
    await expect(store().put("daily/1.gpg", file, 30)).rejects.toThrow("(409, ObjectLockedByBucketPolicy)");
  });

  it("does not take an unknown answer for an empty list, and says when there is no answer", async () => {
    bend = () => ({ status: 200, body: "<html>welcome</html>" });
    await expect(store().names("daily/")).rejects.toThrow("an unknown answer");
    await expect(store({ endpoint: "http://127.0.0.1:1" }).names("daily/")).rejects.toThrow("The backup store did not list its copies (no answer)");
    bend = () => null;
    await expect(store().get("daily/none.gpg", path.join(dir, "none"))).rejects.toThrow("(404, NoSuchKey)");
  });
});
