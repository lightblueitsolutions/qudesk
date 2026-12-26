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
  /** What is wrong with the end of the copies in a folder, or null. Asked by a job of its own, never in the way of a copy or a release. */
  wrongEnd: (folder: string, days: number) => Promise<string | null>;
};

const DAY = 86_400_000;
/** The store removes a copy within about a day of its last day. Later than this, it is not doing it. */
const LATE_DAYS = 3;

/** An answer that no second try makes better. */
class WrongAnswer extends Error {}

async function sha256(file: string): Promise<string> {
  const h = createHash("sha256");
  await pipeline(fs.createReadStream(file), h);
  return h.digest("hex");
}

/** A value from the store's answer to "which copies do you hold". Its names are our own: letters, digits, - . / */
const value = (xml: string, tag: string) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)?.[1];

/**
 * The private bucket in Cloudflare R2 (D-0271), through the S3 interface. The bucket's own rules
 * give every copy its last day by its folder and refuse to remove one early (docs/runbook.md); this
 * key cannot change those rules. An error names the step, the answer's number and
 * the store's one-word reason, never more of its text.
 */
export function bucketStore(o: { endpoint: string; bucket: string; keyId: string; secret: string; region?: string; now?: () => number; patience?: { small: number; copy: number }; pause?: number }): Store {
  const client = new AwsClient({ accessKeyId: o.keyId, secretAccessKey: o.secret, service: "s3", region: o.region ?? "auto", retries: 0 });
  // Cloudflare shows the address with and without the bucket behind it. Both work.
  const root = `${o.endpoint.replace(/\/+$/, "").replace(new RegExp(`/${o.bucket}$`), "")}/${o.bucket}`;
  const now = o.now ?? Date.now;
  // How long one try may take: a list or a look, and a whole copy.
  const patience = o.patience ?? { small: 30_000, copy: 15 * 60_000 };

  /**
   * One question and the reading of its answer. A short fault, also in the middle of an answer, is
   * tried again. The store's own word for a refusal is one of a fixed list, such as AccessDenied.
   */
  async function ask<T>(what: string, url: string, init: RequestInit, limit: number, read: (res: Response) => Promise<T>): Promise<T> {
    for (let i = 1; ; i++) {
      let said: (string | number)[] = ["no answer"];
      let again = true;
      // The limit is given to fetch itself, with a timer that holds it. Inside the signed request it
      // is lost when Node tidies its memory, and a silent store would be waited for without end.
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), limit);
      try {
        const res = await fetch(await client.sign(url, init), { signal: stop.signal });
        said = ["the answer broke off"];
        if (res.ok) return await read(res);
        const word = /<Code>([A-Za-z]{1,40})<\/Code>/.exec(await res.text())?.[1];
        // The first try arrived although its answer was lost: a copy cannot be written over.
        if (i > 1 && init.method === "PUT" && word === "ObjectLockedByBucketPolicy") return await read(res);
        said = word ? [res.status, word] : [res.status];
        again = res.status >= 500 || res.status === 429;
      } catch (e) {
        if (e instanceof WrongAnswer) throw e;
        // A fault of this machine's own disk is not the store's, and no second try mends it.
        const { syscall, code } = e as NodeJS.ErrnoException;
        if (syscall) throw new Error(`This machine could not keep the copy (${code})`);
      } finally {
        clearTimeout(timer);
      }
      if (i === 3 || !again) throw new Error(`The backup store did not ${what} (${said.join(", ")})`);
      await new Promise((r) => setTimeout(r, i * (o.pause ?? 2_000)));
    }
  }

  async function held(prefix: string): Promise<{ name: string; at: number }[]> {
    const out: { name: string; at: number }[] = [];
    let next: string | undefined;
    do {
      const q = new URLSearchParams({ "list-type": "2", prefix });
      if (next) q.set("continuation-token", next);
      const xml = await ask("list its copies", `${root}?${q}`, {}, patience.small, (res) => res.text());
      const more = value(xml, "IsTruncated");
      next = more === "true" ? value(xml, "NextContinuationToken") : undefined;
      // A list that may be cut off is no list: an older copy would pass for the newest.
      if (!xml.includes("<ListBucketResult") || (more !== "false" && !next)) throw new WrongAnswer("The backup store did not list its copies (an unknown answer)");
      for (const [, one] of xml.matchAll(/<Contents>(.*?)<\/Contents>/gs)) {
        const name = value(one!, "Key");
        const at = Date.parse(value(one!, "LastModified") ?? "");
        if (!name || Number.isNaN(at)) throw new WrongAnswer("The backup store did not list its copies (an unknown answer)");
        out.push({ name, at });
      }
    } while (next);
    return out.sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  return {
    async put(name, file) {
      const body = await fs.openAsBlob(file);
      const headers = { "content-type": "application/octet-stream", "x-amz-content-sha256": await sha256(file) };
      await ask("take the copy", `${root}/${name}`, { method: "PUT", body, headers }, patience.copy, (res) => res.arrayBuffer().catch(() => {}));
      const size = await ask("show the copy", `${root}/${name}`, { method: "HEAD" }, patience.small, async (res) => res.headers.get("content-length"));
      if (Number(size) !== body.size) throw new Error("The backup store holds a copy of another size");
    },
    async names(prefix) {
      return (await held(prefix)).map((c) => c.name);
    },
    async get(name, file) {
      await ask("give the copy", `${root}/${name}`, {}, patience.copy, async (res) => {
        if (!res.body) throw new WrongAnswer("The backup store did not give the copy (an empty answer)");
        await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), fs.createWriteStream(file));
      });
    },
    // The privacy text promises an end to every copy, so a store that gives none is a fault. Two ways
    // to see it: the last day the store itself names for the newest copy, and the age of the oldest.
    async wrongEnd(folder, days) {
      const all = (await held(folder)).sort((a, b) => a.at - b.at);
      if (!all.length) return null;
      if (all[0]!.at < now() - (days + LATE_DAYS) * DAY) return `The backup store keeps copies in ${folder} past their last day`;
      const newest = all.at(-1)!;
      const said = await ask("show the copy", `${root}/${newest.name}`, { method: "HEAD" }, patience.small, async (res) => res.headers.get("x-amz-expiration"));
      if (!said) return `The backup store names no last day for the copies in ${folder}`;
      const kept = (Date.parse(/expiry-date="([^"]+)"/.exec(said)?.[1] ?? "") - newest.at) / DAY;
      return kept >= days - 1 && kept <= days + LATE_DAYS ? null : `The backup store gives the copies in ${folder} a wrong last day`;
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
    // A folder removes nothing by itself; whoever downloaded a copy removes it.
    wrongEnd: async () => null,
  };
}
