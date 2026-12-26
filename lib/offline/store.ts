/**
 * What a front desk keeps on its device (06 §5, D-0347; browser only). Each check-in is a
 * record of its own, so that saving one never overwrites another. Names and mobiles are
 * locked with a key that can be used here but not read out; signing out throws the names
 * away, and the key too when nothing waits to be sent. A sign-in that has run out by itself
 * (07 §3.2) counts as signed out here too, also without internet.
 */
import { tokenText } from "@/lib/format/token";
import type { CheckIn, Day, Desk, KeptBooking, Who } from "./queue";
import { deskNow, freeNumbers } from "./queue";
import type { Labels } from "@/lib/labels/format";
import type { DateFormat, TimeFormat } from "@/lib/time/clock";

/** The desk as the offline page draws it. No visitor is in it. */
export interface DeskProfile extends Desk {
  counter_id: string; labels: Labels; country_code: string; time_zone: string; time_format: TimeFormat; date_format: DateFormat;
  can_walk_in: boolean; can_no_mobile: boolean;
  /** Who is signed in, and when that ends by itself. */
  user_id: string; idle_hours: number; signed_out_at: string | null;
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

/** Saving names and throwing them away take turns, in every window. */
const inTurn = <T>(work: () => Promise<T>) => navigator.locks.request("qudesk-names", work) as Promise<T>;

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
export async function saveDesk(profile: DeskProfile, bookings: Record<string, KeptBooking[]>, asOf: number): Promise<void> {
  await inTurn(async () => {
    // Somebody signed out while the answer was on its way: these names are not wanted any more.
    if ((await signOuts()) !== asOf || (await isLeaving())) return;
    await put({ [deskKey(profile.location_id)]: profile, [bookingsKey(profile.location_id)]: await close(bookings), last_desk: profile.location_id, signed_out: false, last_use: Date.now() });
  });
}
/** How many sign-outs this device has seen. */
export const signOuts = async () => (await get<number>("sign_outs")) ?? 0;
export async function loadDesk(location?: string): Promise<DeskProfile | null> {
  const id = location ?? (await get<string>("last_desk"));
  return id ? (await get<DeskProfile>(deskKey(id))) ?? null : null;
}
export async function loadBookings(location: string, day: Day): Promise<KeptBooking[]> {
  if (await isSignedOut()) return [];
  return (await openBox<Record<string, KeptBooking[]>>(await get<Box>(bookingsKey(location))))?.[day.business_date] ?? [];
}
/** Whether no name may be read here: somebody signed out, or the sign-in ran out by itself, with or without internet. */
async function mustBeShut(): Promise<boolean> {
  if ((await get<boolean>("signed_out")) || (await isLeaving())) return true;
  const [desk, use] = [await loadDesk(), await get<number>("last_use")];
  if (!desk || use === undefined) return false;
  const now = new Date();
  // Hours without use are counted by this computer alone; the daily time is the branch's, so a wrong clock is put right.
  return now.getTime() - use > desk.idle_hours * 3_600_000 || (desk.signed_out_at !== null && deskNow(desk, now).getTime() > new Date(desk.signed_out_at).getTime());
}
/** The same, and what has run out is closed for good: nothing done here later opens it again but a sign-in. */
export async function isSignedOut(): Promise<boolean> {
  if (!(await mustBeShut())) return false;
  if (!(await get<boolean>("signed_out"))) await closeDesk();
  return true;
}
/** Somebody signed out here, and QuDesk has not confirmed yet: the sign-in is ended as soon as it can be. */
export const isLeaving = async () => (await get<boolean>("leaving")) ?? false;
export const hasLeft = () => put({ leaving: false });

/** Saves a check-in with the next free number of its day, both in one step. Null when none is left. */
export const addCheckIn = (record: Omit<CheckIn, "token_number" | "token">, who: Who): Promise<CheckIn | null> => inTurn(async () => {
  const [box, shut] = [await close(who), await mustBeShut()];
  // Written to the disk before the token is printed: a power cut must not lose it.
  const tx = (await db()).transaction([KV, CHECK_INS], "readwrite", { durability: "strict" });
  const [desk, taken] = await Promise.all([
    done(tx.objectStore(KV).get(deskKey(record.location_id))) as Promise<DeskProfile | undefined>,
    done(tx.objectStore(CHECK_INS).getAll()) as Promise<Stored[]>,
  ]);
  const day = desk?.days.find((d) => d.business_date === record.business_date);
  const n = day ? freeNumbers(day, taken.filter((x) => x.location_id === record.location_id))[0] : undefined;
  if (n === undefined) { tx.abort(); return null; }
  const made: CheckIn = { ...record, token_number: n, token: tokenText(who.prefix, n, day!.token_digits) };
  tx.objectStore(CHECK_INS).put({ ...made, box } satisfies Stored);
  if (!shut) tx.objectStore(KV).put(Date.now(), "last_use");
  await finished(tx);
  return made;
});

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
 * desk can open without internet the next morning. `leaving` marks, in the same step, that
 * the sign-in itself still has to end.
 */
export const closeDesk = (leaving = false): Promise<void> => inTurn(async () => {
  await takeFirstVersion();
  const tx = (await db()).transaction([KV, CHECK_INS], "readwrite");
  const [kv, s] = [tx.objectStore(KV), tx.objectStore(CHECK_INS)];
  kv.put(true, "signed_out");
  if (leaving) kv.put(true, "leaving");
  kv.put(((await done(kv.get("sign_outs"))) as number | undefined ?? 0) + 1, "sign_outs");
  for (const k of (await done(kv.getAllKeys())) as string[]) if (k.startsWith("bookings:")) kv.delete(k);
  const rows = (await done(s.getAll())) as Stored[];
  for (const c of rows) if (c.state === "sent") s.delete(c.cid);
  if (rows.every((c) => c.state === "sent")) kv.delete(LOCK);
  await finished(tx);
});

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
/** Moves check-ins that the first version left into the locked store, then clears everything else it kept but the device's own name. A window with the old page may still add some. */
export async function takeFirstVersion(entityId = ""): Promise<void> {
  const pending = await firstGet<First[]>("pending");
  if (pending === undefined && !(await first().then((x) => { x?.close(); return x; }))) return;
  await deviceKey();
  const made = await Promise.all((pending ?? []).map(async (p): Promise<Stored> => ({
    cid: p.cid, entity_id: entityId, location_id: p.location_id, business_date: p.business_date, token_number: p.token_number, token: String(p.token_number),
    occurred_at: p.occurred_at, shift_id: p.shift_id, booking_id: null, headcount: p.headcount, made_by: null, state: "waiting", note: null, review: [], day_over: false,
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
  for (const k of (await done(s.getAllKeys())) as string[]) if (k !== "pending" && k !== "device_key") s.delete(k);
  await finished(otx);
  old.close();
}
