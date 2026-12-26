import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import v8 from "node:v8";
import vm from "node:vm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ends as checkEnds } from "./backup";
import { bucketStore } from "./store";

/** A small stand-in for the S3 interface: what it was asked, and answers a test can bend. */
const held = new Map<string, { bytes: Buffer; at: number }>();
let asked: { method: string; url: string; auth: string; sum: string }[] = [];
let bend: (method: string, n: number) => { status: number; body?: string; headers?: Record<string, string>; keep?: boolean; cut?: boolean; silent?: boolean } | null = () => null;
/** The days the stand-in keeps a copy, as its answer names them. Null: it names none. */
let ends: number | string | null = null;
const NOW = Date.parse("2027-02-10T00:00:00Z");
const DAY = 86_400_000;

const server = http.createServer(async (req, res) => {
  const bytes = Buffer.concat(await Array.fromAsync(req as AsyncIterable<Buffer>));
  const u = new URL(req.url!, "http://x");
  asked.push({ method: req.method!, url: req.url!, auth: String(req.headers.authorization), sum: String(req.headers["x-amz-content-sha256"]) });
  const name = u.pathname.replace(/^\/copies\/?/, "");
  const other = bend(req.method!, asked.filter((a) => a.method === req.method).length);
  if (req.method === "PUT" && (!other || other.keep)) held.set(name, { bytes, at: NOW });
  // No answer at all, or one that stops in the middle and stays open.
  if (other?.silent) return void (other.body && res.writeHead(200, other.headers).write(other.body));
  if (other?.cut) return void res.writeHead(200, other.headers).write(other.body, () => res.destroy());
  if (other && (other.status !== 200 || other.body !== undefined)) return void res.writeHead(other.status, other.headers).end(other.body);
  if (req.method === "PUT") return void res.writeHead(200).end();
  if (name) {
    const one = held.get(name);
    return void (one ? res.writeHead(200, { "content-length": one.bytes.length, ...other?.headers,
      ...(ends === null ? {} : { "x-amz-expiration": typeof ends === "string" ? ends : `expiry-date="${new Date(one.at + ends * DAY).toUTCString()}", rule-id="x"` }) }).end(req.method === "HEAD" ? undefined : one.bytes) : res.writeHead(404).end("<Error><Code>NoSuchKey</Code></Error>"));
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
  ends = null;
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

  it("tells when copies stay past their last day, and never stops a new copy for it", async () => {
    ends = 30;
    held.set("daily/old.gpg", { bytes: Buffer.from("x"), at: NOW - 34 * DAY });
    await store().put("daily/new.gpg", file, 30);
    expect(await store().wrongEnd("daily/", 30)).toBe("The backup store keeps copies in daily/ past their last day");
    // Another folder has its own number of days, and an empty one has nothing to tell.
    ends = 366;
    held.set("monthly/old.gpg", { bytes: Buffer.from("x"), at: NOW - 200 * DAY });
    expect(await store().wrongEnd("monthly/", 366)).toBeNull();
    expect(await store().wrongEnd("proven/", 30)).toBeNull();
  });

  it("tells when the store names no last day, a wrong one or an unreadable one", async () => {
    await store().put("daily/1.gpg", file, 30);
    const said = async (n: number | string | null) => { ends = n; return store().wrongEnd("daily/", 30); };
    expect(await said(30)).toBeNull();
    expect(await said(31)).toBeNull();
    expect(await said(null)).toBe("The backup store names no last day for the copies in daily/");
    for (const wrong of [1, 90, "something else"]) expect(await said(wrong), String(wrong)).toBe("The backup store gives the copies in daily/ a wrong last day");
  });

  it("does not take a copy of another size for the copy", async () => {
    bend = (m) => (m === "HEAD" ? { status: 200, body: "", headers: { "content-length": "1" } } : null);
    await expect(store().put("daily/1.gpg", file, 30)).rejects.toThrow("holds a copy of another size");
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

  it("reads again when an answer breaks off in the middle", async () => {
    await store().put("daily/1.gpg", file, 30);
    let cut = 1;
    bend = (m) => (m === "GET" && cut-- > 0 ? { status: 200, body: "a lock", headers: { "content-length": "13" }, cut: true } : null);
    const back = path.join(dir, "back-2");
    await store().get("daily/1.gpg", back);
    expect(fs.readFileSync(back, "utf8")).toBe("a locked copy");
    cut = 3;
    await expect(store().get("daily/1.gpg", back)).rejects.toThrow("The backup store did not give the copy (the answer broke off)");
  });

  it("gives up on a store that says nothing, or stops in the middle, also while Node tidies its memory", async () => {
    // The limit was once lost in exactly that moment, and the wait had no end.
    v8.setFlagsFromString("--expose_gc");
    const tidy = setInterval(vm.runInNewContext("gc") as () => void, 10);
    const short = store({ patience: { small: 150, copy: 300 } });
    try {
      bend = () => ({ status: 200, silent: true });
      await expect(short.names("daily/")).rejects.toThrow("The backup store did not list its copies (no answer)");
      await expect(short.put("daily/1.gpg", file, 30)).rejects.toThrow("The backup store did not take the copy (no answer)");
      expect(asked.map((a) => a.method)).toEqual(["GET", "GET", "GET", "PUT", "PUT", "PUT"]);
      bend = () => ({ status: 200, silent: true, body: "a lock", headers: { "content-length": "13" } });
      await expect(short.get("daily/1.gpg", path.join(dir, "back-3"))).rejects.toThrow("The backup store did not give the copy (the answer broke off)");
    } finally {
      clearInterval(tidy);
    }
  });

  it("names a fault of its own disk as that, at once", async () => {
    await store().put("daily/1.gpg", file, 30);
    asked = [];
    await expect(store().get("daily/1.gpg", path.join(dir, "no-such-folder", "back"))).rejects.toThrow("This machine could not keep the copy (ENOENT)");
    expect(asked).toHaveLength(1);
  });

  it("asks each folder for its own number of days and names every one that is wrong", async () => {
    ends = 30;
    for (const f of ["daily/1.gpg", "proven/1.gpg"]) await store().put(f, file, 30);
    await checkEnds(store());
    await store().put("monthly/1.gpg", file, 366);
    held.set("daily/0.gpg", { bytes: Buffer.from("x"), at: NOW - 34 * DAY });
    await expect(checkEnds(store())).rejects.toThrow("The backup store keeps copies in daily/ past their last day. The backup store gives the copies in monthly/ a wrong last day");
  });

  it("does not take a list that is cut off for the whole list", async () => {
    for (const end of ["<IsTruncated>true</IsTruncated>", ""]) {
      bend = () => ({ status: 200, body: `<ListBucketResult>${end}</ListBucketResult>` });
      await expect(store().names("daily/"), end).rejects.toThrow("an unknown answer");
    }
  });

  it("does not take an unknown answer for an empty list, and says when there is no answer", async () => {
    bend = () => ({ status: 200, body: "<html>welcome</html>" });
    await expect(store().names("daily/")).rejects.toThrow("an unknown answer");
    await expect(store({ endpoint: "http://127.0.0.1:1" }).names("daily/")).rejects.toThrow("The backup store did not list its copies (no answer)");
    bend = () => null;
    await expect(store().get("daily/none.gpg", path.join(dir, "none"))).rejects.toThrow("(404, NoSuchKey)");
  });
});
