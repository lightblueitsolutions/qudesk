/** The way of a file of the app into Supabase's own storage (D-0402), as the workflow "App files" goes it. */
import { createClient } from "@supabase/supabase-js";
import { afterAll, expect, it } from "vitest";
import { APP_FILES, appFileUrl } from "@/lib/app-files/files";
import { placeFor } from "@/lib/app-files/place";
import { upload } from "@/scripts/app-files/publish";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const db = createClient(url, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
const path = "voice/en-00000000000000aa.qdv";
const say = (t: string) => new Uint8Array(new TextEncoder().encode(t));
afterAll(async () => { await db.storage.from(APP_FILES).remove([path]); });

it("a new file gets a place, goes in once, can be read in parts by anybody, and is never replaced", async () => {
  const first = await placeFor(db, path);
  const second = await placeFor(db, path);
  await upload(first!, "application/octet-stream", say("0123456789"));
  expect(await placeFor(db, path)).toBeNull();
  await expect(upload(second!, "application/octet-stream", say("another"))).rejects.toThrow(/not taken/);

  const part = await fetch(appFileUrl(url, path), { headers: { Range: "bytes=2-4", Origin: "https://tv.example.test" } });
  expect([part.status, await part.text(), part.headers.get("access-control-allow-origin")]).toEqual([206, "234", "*"]);
});
