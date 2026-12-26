import type { SupabaseClient } from "@supabase/supabase-js";
import { APP_FILES } from "./files";

/**
 * An address that takes exactly this one new file, or null when the file is there (D-0402).
 * A file that is there is never replaced. Throws when the store gives no clear answer.
 */
export async function placeFor(db: SupabaseClient, path: string): Promise<string | null> {
  const store = db.storage.from(APP_FILES);
  const [folder, name] = [path.slice(0, path.lastIndexOf("/")), path.slice(path.lastIndexOf("/") + 1)];
  const { data: files, error: unread } = await store.list(folder, { search: name });
  if (unread) throw unread;
  if (files.some((f) => f.name === name)) return null;
  const { data, error } = await store.createSignedUploadUrl(path, { upsert: false });
  if (error) throw error;
  return data.signedUrl;
}
