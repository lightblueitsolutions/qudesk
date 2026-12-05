/**
 * A tiny IndexedDB key-value store for the front desk's offline data (browser only):
 * the device key, today's reservation per location, and the replay queue.
 */
const DB = "qudesk-desk";
const STORE = "kv";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

export async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** One key per device, kept for good; it names the device's reserved numbers on the server. */
export async function deviceKey(): Promise<string> {
  const k = await idbGet<string>("device_key");
  if (k) return k;
  const fresh = crypto.randomUUID();
  await idbSet("device_key", fresh);
  return fresh;
}
