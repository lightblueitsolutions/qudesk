/**
 * What a front desk keeps on its device (06 §5, D-0347; browser only). Each check-in is a
 * record of its own, so that saving one never overwrites another. Names and mobiles are
 * locked with a key that can be used here but not read out; signing out throws the names
 * away, and the key too when nothing waits to be sent.
 */
import type { CheckIn, Day, Desk, KeptBooking, Who } from "./queue";
import { freeNumbers } from "./queue";
import type { Labels } from "@/lib/labels/format";
import type { TimeFormat } from "@/lib/time/clock";

/** The desk as the offline page draws it. No visitor is in it. */
export interface DeskProfile extends Desk {
  counter_id: string; labels: Labels; country_code: string; time_zone: string; time_format: TimeFormat;
  can_walk_in: boolean; can_no_mobile: boolean;
}
interface Box { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer }
type Stored = CheckIn & { box: Box };
export type Opened = CheckIn & { who: Who | null };

const DB = "qudesk-desk-2";
const KV = "kv";
const CHECK_INS = "check_ins";
/** The first version kept everything, names too, as plain values in this database. */
const FIRST_DB = "qudesk-desk";

const done = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
const finished = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });

let opening: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(KV); req.result.createObjectStore(CHECK_INS, { keyPath: "cid" }); };
    req.onsuccess = () => {
      // A later version of this page may change the store: never stand in its way.
      req.result.onversionchange = () => { req.result.close(); opening = null; };
      resolve(req.result);
    };
    req.onerror = () => { opening = null; reject(req.error); };
  });
  return opening;
}
async function get<T>(key: string): Promise<T | undefined> {
  return done((await db()).transaction(KV).objectStore(KV).get(key)) as Promise<T | undefined>;
}
async function put(values: Record<string, unknown>): Promise<void> {
  const tx = (await db()).transaction(KV, "readwrite");
  for (const [k, v] of Object.entries(values)) tx.objectStore(KV).put(v, k);
  await finished(tx);
}

/** A value made once per device; whoever comes second gets the first one's. */
async function once<T>(key: string, fresh: T): Promise<T> {
  const tx = (await db()).transaction(KV, "readwrite");
  const s = tx.objectStore(KV);
  const have = (await done(s.get(key))) as T | undefined;
  if (have === undefined) s.put(fresh, key);
  await finished(tx);
  return have ?? fresh;
}

/** One key per device, kept for good; it names the device's numbers on the server. */
export async function deviceKey(): Promise<string> {
  return (await get<string>("device_key")) ?? once("device_key", (await firstGet<string>("device_key")) ?? crypto.randomUUID());
}

const LOCK = "lock_key";
const lockKey = async () => (await get<CryptoKey>(LOCK)) ?? once(LOCK, await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]));
async function close(value: unknown): Promise<Box> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv, data: await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await lockKey(), new TextEncoder().encode(JSON.stringify(value))) };
}
async function openBox<T>(box: Box | undefined): Promise<T | null> {
  if (!box) return null;
  try {
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: box.iv }, await lockKey(), box.data))) as T;
  } catch { return null; }
}

const deskKey = (location: string) => `desk:${location}`;
const bookingsKey = (location: string) => `bookings:${location}`;

/** Saved whenever the desk is online: from now on this device can check people in without internet. */
export async function saveDesk(profile: DeskProfile, bookings: Record<string, KeptBooking[]>): Promise<void> {
  await put({ [deskKey(profile.location_id)]: profile, [bookingsKey(profile.location_id)]: await close(bookings), last_desk: profile.location_id, signed_out: false });
}
export async function loadDesk(location?: string): Promise<DeskProfile | null> {
  const id = location ?? (await get<string>("last_desk"));
  return id ? (await get<DeskProfile>(deskKey(id))) ?? null : null;
}
export async function loadBookings(location: string, day: Day): Promise<KeptBooking[]> {
  if (await isSignedOut()) return [];
  return (await openBox<Record<string, KeptBooking[]>>(await get<Box>(bookingsKey(location))))?.[day.business_date] ?? [];
}
export const isSignedOut = async () => (await get<boolean>("signed_out")) ?? false;

/** Saves a check-in with the next free number of its day, both in one step. Null when none is left. */
export async function addCheckIn(record: Omit<CheckIn, "token_number" | "token">, who: Who): Promise<CheckIn | null> {
  const box = await close(who);
  const tx = (await db()).transaction([KV, CHECK_INS], "readwrite");
  const [desk, taken] = await Promise.all([
    done(tx.objectStore(KV).get(deskKey(record.location_id))) as Promise<DeskProfile | undefined>,
    done(tx.objectStore(CHECK_INS).getAll()) as Promise<Stored[]>,
  ]);
  const day = desk?.days.find((d) => d.business_date === record.business_date);
  const n = day ? freeNumbers(day, taken.filter((x) => x.location_id === record.location_id))[0] : undefined;
  if (n === undefined) { tx.abort(); return null; }
  const made: CheckIn = { ...record, token_number: n, token: `${who.prefix ? `${who.prefix}-` : ""}${n}` };
  tx.objectStore(CHECK_INS).put({ ...made, box } satisfies Stored);
  await finished(tx);
  return made;
}

/** Every check-in still on this device, oldest first. Without names once somebody signed out. */
export async function listCheckIns(): Promise<Opened[]> {
  const rows = (await done((await db()).transaction(CHECK_INS).objectStore(CHECK_INS).getAll())) as Stored[];
  const shut = await isSignedOut();
  const out = await Promise.all(rows.map(async ({ box, ...c }) => ({ ...c, who: shut ? null : await openBox<Who>(box) })));
  return out.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
}

/** Changes one check-in, or removes it with `null`. A number that was used at the branch leaves the kept ones in the same step. */
export async function changeCheckIn(cid: string, change: Partial<Pick<CheckIn, "state" | "note" | "review" | "day_over">> | null, spent = false): Promise<void> {
  const tx = (await db()).transaction([KV, CHECK_INS], "readwrite");
  const s = tx.objectStore(CHECK_INS);
  const row = (await done(s.get(cid))) as Stored | undefined;
  if (row) {
    if (change) s.put({ ...row, ...change }); else s.delete(cid);
    if (spent) {
      const desk = (await done(tx.objectStore(KV).get(deskKey(row.location_id)))) as DeskProfile | undefined;
      if (desk) {
        tx.objectStore(KV).put({ ...desk, days: desk.days.map((d) => (d.business_date === row.business_date ? { ...d, numbers: d.numbers.filter((n) => n !== row.token_number) } : d)) }, deskKey(row.location_id));
      }
    }
  }
  await finished(tx);
}

/** How many check-ins wait on this device, refused ones included. */
export async function unsentCount(): Promise<number> {
  await takeFirstVersion();
  return ((await done((await db()).transaction(CHECK_INS).objectStore(CHECK_INS).getAll())) as Stored[]).filter((c) => c.state !== "sent").length;
}

/**
 * Sign-out: no name can be read here afterwards. What waits to be sent stays, locked, until
 * somebody of the organisation signs in on this device. Numbers and shifts stay, so that the
 * desk can open without internet the next morning.
 */
export async function closeDesk(): Promise<void> {
  await takeFirstVersion();
  const tx = (await db()).transaction([KV, CHECK_INS], "readwrite");
  const [kv, s] = [tx.objectStore(KV), tx.objectStore(CHECK_INS)];
  kv.put(true, "signed_out");
  for (const k of (await done(kv.getAllKeys())) as string[]) if (k.startsWith("bookings:")) kv.delete(k);
  const rows = (await done(s.getAll())) as Stored[];
  for (const c of rows) if (c.state === "sent") s.delete(c.cid);
  if (rows.every((c) => c.state === "sent")) kv.delete(LOCK);
  await finished(tx);
}

// ------------------------------------------------------------ the first version
interface First { cid: string; location_id: string; token_number: number; business_date: string; occurred_at: string; shift_id: string; provider: string; name: string; phone: string | null; headcount: number; consent: boolean }
async function first(): Promise<IDBDatabase | null> {
  const all = await indexedDB.databases?.().catch(() => []) ?? [];
  if (!all.some((d) => d.name === FIRST_DB)) return null;
  const old = await done(indexedDB.open(FIRST_DB));
  if (old.objectStoreNames.contains(KV)) return old;
  old.close();
  return null;
}
async function firstGet<T>(key: string): Promise<T | undefined> {
  const old = await first().catch(() => null);
  if (!old) return undefined;
  try { return (await done(old.transaction(KV).objectStore(KV).get(key))) as T | undefined; } finally { old.close(); }
}
/** Moves check-ins that the first version left into the locked store, then clears its names. A window with the old page may still add some. */
export async function takeFirstVersion(entityId = ""): Promise<void> {
  const pending = await firstGet<First[]>("pending");
  if (!pending?.length) return;
  await deviceKey();
  const made = await Promise.all(pending.map(async (p): Promise<Stored> => ({
    cid: p.cid, entity_id: entityId, location_id: p.location_id, business_date: p.business_date, token_number: p.token_number, token: String(p.token_number),
    occurred_at: p.occurred_at, shift_id: p.shift_id, booking_id: null, headcount: p.headcount, state: "waiting", note: null, review: [], day_over: false,
    box: await close({ name: p.name, phone: p.phone, consent: p.consent, provider: p.provider, prefix: null } satisfies Who),
  })));
  const tx = (await db()).transaction(CHECK_INS, "readwrite");
  for (const c of made) tx.objectStore(CHECK_INS).put(c);
  await finished(tx);
  const old = await first();
  if (!old) return;
  const otx = old.transaction(KV, "readwrite");
  const s = otx.objectStore(KV);
  const now = ((await done(s.get("pending"))) as First[] | undefined) ?? [];
  s.put(now.filter((p) => !made.some((c) => c.cid === p.cid)), "pending");
  await finished(otx);
  old.close();
}
