import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { get, list, put } from "@vercel/blob";

/** Where the locked copies are kept. Each copy is given its last day when it is put there. */
export type Store = {
  put: (name: string, file: string, days: number) => Promise<void>;
  names: (prefix: string) => Promise<string[]>;
  get: (name: string, file: string) => Promise<void>;
};

/** The private Vercel Blob store in Mumbai. The store itself removes a copy after its last day. */
export function blobStore(token: string): Store {
  return {
    async put(name, file, days) {
      const kept = await put(name, fs.createReadStream(file), { access: "private", token, multipart: true, ttlDays: days, contentType: "application/octet-stream" });
      // The privacy text promises an end to every copy, so a store that gives none is a fault.
      if (!kept.expiresAt) throw new Error("The store did not give the copy a last day");
    },
    async names(prefix) {
      const out: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await list({ prefix, cursor, token });
        out.push(...page.blobs.map((b) => b.pathname));
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return out.sort();
    },
    async get(name, file) {
      const found = await get(name, { access: "private", token, useCache: false });
      if (!found?.stream) throw new Error(`No copy named ${name}`);
      await pipeline(Readable.fromWeb(found.stream as Parameters<typeof Readable.fromWeb>[0]), fs.createWriteStream(file));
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
