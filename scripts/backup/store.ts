import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { AwsClient } from "aws4fetch";

/** Where the locked copies are kept. Each copy is given its last day when it is put there. */
export type Store = {
  put: (name: string, file: string, days: number) => Promise<void>;
  names: (prefix: string) => Promise<string[]>;
  get: (name: string, file: string) => Promise<void>;
};

const DAY = 86_400_000;
/** The store removes a copy within about a day of its last day. Later than this, it is not doing it. */
const LATE_DAYS = 3;

async function sha256(file: string): Promise<string> {
  const h = createHash("sha256");
  await pipeline(fs.createReadStream(file), h);
  return h.digest("hex");
}

/** A value from the store's answer to "which copies do you hold". Its names are our own: letters, digits, - . / */
const value = (xml: string, tag: string) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)?.[1];

/**
 * The private bucket in Cloudflare R2 (D-0271), through the S3 interface. The bucket's own rules
 * remove a copy after its last day and keep anyone from removing one early (docs/runbook.md); this
 * key cannot change those rules. An error names the step, the answer's number and
 * the store's one-word reason, never more of its text.
 */
export function bucketStore(o: { endpoint: string; bucket: string; keyId: string; secret: string; region?: string; now?: () => number; patience?: number; pause?: number }): Store {
  const client = new AwsClient({ accessKeyId: o.keyId, secretAccessKey: o.secret, service: "s3", region: o.region ?? "auto", retries: 0 });
  // Cloudflare shows the address with and without the bucket behind it. Both work.
  const root = `${o.endpoint.replace(/\/+$/, "").replace(new RegExp(`/${o.bucket}$`), "")}/${o.bucket}`;
  const now = o.now ?? Date.now;

  /** A short fault is tried again. The store's own word for a refusal is one of a fixed list, such as AccessDenied. */
  async function ask(what: string, url: string, init: RequestInit = {}): Promise<Response> {
    for (let i = 1; ; i++) {
      const res = await client.fetch(url, { ...init, signal: AbortSignal.timeout(o.patience ?? 15 * 60_000) }).catch(() => null);
      if (res?.ok) return res;
      const word = /<Code>([A-Za-z]{1,40})<\/Code>/.exec((await res?.text().catch(() => "")) ?? "")?.[1];
      // The first try arrived although its answer was lost: a copy cannot be written over.
      if (i > 1 && init.method === "PUT" && word === "ObjectLockedByBucketPolicy") return new Response();
      if (i === 3 || (res && res.status < 500 && res.status !== 429)) throw new Error(`The backup store did not ${what} (${[res?.status ?? "no answer", word].filter(Boolean).join(", ")})`);
      await new Promise((r) => setTimeout(r, i * (o.pause ?? 2_000)));
    }
  }

  async function held(prefix: string): Promise<{ name: string; at: number }[]> {
    const out: { name: string; at: number }[] = [];
    let next: string | undefined;
    do {
      const q = new URLSearchParams({ "list-type": "2", prefix });
      if (next) q.set("continuation-token", next);
      const xml = await (await ask("list its copies", `${root}?${q}`)).text();
      if (!xml.includes("<ListBucketResult")) throw new Error("The backup store did not list its copies (an unknown answer)");
      for (const [, one] of xml.matchAll(/<Contents>(.*?)<\/Contents>/gs)) {
        const name = value(one!, "Key");
        const at = Date.parse(value(one!, "LastModified") ?? "");
        if (!name || Number.isNaN(at)) throw new Error("The backup store did not list its copies (an unknown answer)");
        out.push({ name, at });
      }
      next = value(xml, "IsTruncated") === "true" ? value(xml, "NextContinuationToken") : undefined;
    } while (next);
    return out.sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  return {
    async put(name, file, days) {
      const body = await fs.openAsBlob(file);
      const res = await ask("take the copy", `${root}/${name}`, {
        method: "PUT",
        body,
        headers: { "content-type": "application/octet-stream", "x-amz-content-sha256": await sha256(file) },
      });
      await res.body?.cancel();
      // The privacy text promises an end to every copy, so a store that gives none is a fault.
      // It is checked twice: by the last day the store names, if it names one, and by the age of what it holds.
      const said = (await ask("show the copy", `${root}/${name}`, { method: "HEAD" })).headers.get("x-amz-expiration");
      if (said) {
        const end = Date.parse(/expiry-date="([^"]+)"/.exec(said)?.[1] ?? "");
        if (!(end <= now() + (days + LATE_DAYS) * DAY)) throw new Error("The backup store keeps the copy past its last day");
      }
      const folder = name.slice(0, name.indexOf("/") + 1);
      if ((await held(folder)).some((c) => c.at < now() - (days + LATE_DAYS) * DAY)) throw new Error(`The backup store keeps copies in ${folder} past their last day`);
    },
    async names(prefix) {
      return (await held(prefix)).map((c) => c.name);
    },
    async get(name, file) {
      const res = await ask("give the copy", `${root}/${name}`);
      if (!res.body) throw new Error("The backup store did not give the copy (an empty answer)");
      await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), fs.createWriteStream(file));
    },
  };
}

/** A folder, for tests and for a restore from a copy downloaded by hand. */
export function folderStore(root: string): Store {
  return {
    async put(name, file, days) {
      const to = path.join(root, name);
      if (fs.existsSync(to)) throw new Error(`${name} exists`);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(file, to);
      fs.writeFileSync(`${to}.days`, String(days));
    },
    async names(prefix) {
      const dir = path.join(root, prefix);
      return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".gpg")).sort().map((f) => `${prefix}${f}`) : [];
    },
    async get(name, file) {
      fs.copyFileSync(path.join(root, name), file);
    },
  };
}
