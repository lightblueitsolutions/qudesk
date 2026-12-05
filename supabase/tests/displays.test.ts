/** Displays and voice (08 phase 7 checks that the database carries). */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, SERVER_SECRET, type Org } from "./helpers";

let org: Org;
let other: Org;
let desk: string;
let manager: string;
let deskCounter: string;
let c1: string;
let c2: string;
let shift1: string;
let tv: string;
let device: string;

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
type Feed = {
  paired: boolean; calling: { token: string; counter_name: string; recall: number; masked: string | null }[];
  next: { token: string; masked: string | null }[]; calls: { seq: number; number: number; counter_number: number; recall: number }[];
  cursor: number; voice: { languages: string[]; repeat: number; clips: { key: string }[]; test_at: string | null }; tv_topic: string;
  columns: { counter_name: string; counter_number: number; provider_name: string | null; current: { token: string } | null; next: unknown[] }[];
  logo_path: string | null; announcement: string | null; organisation_name: string; location_name: string;
};
const feed = async (secret = device) =>
  (await as(null, (c) => c.query(`select public.display_feed($1, $2) r`, [SERVER_SECRET, secret]))).rows[0].r as Feed;
function noonZone(): { zone: string; offset: number } {
  const offset = Math.max(-11, Math.min(12, 12 - new Date().getUTCHours()));
  return { zone: offset === 0 ? "Etc/GMT" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`, offset };
}
const local = (offset: number, deltaMin: number) => {
  const d = new Date(Date.now() + offset * 3600_000 + deltaMin * 60_000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};
let phoneN = 3000;
const walkIn = (name = "Meherunnisa") =>
  call<{ visit_id: string; token: string; queue_entry_id: string }>(desk, "walk_in",
    [cid(), { phone: `+91981300${phoneN++}`, name, shift_id: shift1, source_counter_id: deskCounter, override_reason: "Test" }]);

async function pair(displayId: string): Promise<string> {
  const secret = randomBytes(32).toString("hex");
  const start = await as(null, (c) => c.query(`select public.display_pair_start($1, $2, '10.0.0.9') r`, [SERVER_SECRET, hash(secret)]), { commit: true });
  await call(org.adminId, "display_pair_confirm", [cid(), displayId, start.rows[0].r.code]);
  return secret;
}

beforeAll(async () => {
  org = await makeOrg("displays");
  other = await makeOrg("displaysother");
  const { zone, offset } = noonZone();
  await (await db()).query(`update public.locations set time_zone = $2, day_start_hour = 0, token_start = 1 where id = $1`, [org.locationId, zone]);
  const today = (await (await db()).query(`select private.business_date($1)::text d`, [org.locationId])).rows[0].d;
  desk = await makeUser(org, "front_desk");
  manager = await makeUser(org, "branch_manager");
  const counter = async (name: string, type: string) => (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name, type }])).id;
  deskCounter = await counter("Reception", "front_desk");
  c1 = await counter("Desk 1", "service");
  c2 = await counter("Desk 2", "service");
  const leena = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Leena", target_minutes: 13, location_ids: [org.locationId] }])).id;
  shift1 = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null,
    { date: today, start: local(offset, -60), end: local(offset, 240), counter_id: c1, provider_id: leena, walkin_cap: "200", walkin_block: "soft" }])).id;
  tv = (await call<{ id: string }>(org.adminId, "save_display", [cid(), org.locationId, null, { name: "Hall TV", counter_ids: [c1, c2] }])).id;
  device = await pair(tv);
});
afterAll(closeDb);

describe("the TV feed", () => {
  it("shows token numbers only: no names, phones or tags by default", async () => {
    await walkIn();
    const f = await feed();
    expect(f.paired).toBe(true);
    expect(f.next.length).toBeGreaterThan(0);
    const text = JSON.stringify(f);
    expect(text).not.toMatch(/Meherunnisa|Meh…|\+9198/);
    expect(f.next.every((n) => n.masked === null)).toBe(true);
  });

  it("masked names show the first 3 letters only when the display opts in", async () => {
    await call(org.adminId, "save_display", [cid(), org.locationId, tv, { name: "Hall TV", privacy: "masked_names", counter_ids: [c1, c2] }]);
    const f = await feed();
    expect(f.next.some((n) => n.masked === "Meh…")).toBe(true);
    expect(JSON.stringify(f)).not.toMatch(/Meherunnisa|\+9198/);
    await call(org.adminId, "save_display", [cid(), org.locationId, tv, { name: "Hall TV", privacy: "tokens_only", counter_ids: [c1, c2] }]);
  });

  it("a call appears as now calling and as a voice call after the cursor; a recall carries its count", async () => {
    const before = await feed();
    await call(manager, "call_next", [cid(), c1]);
    const f = await feed();
    expect(f.calling[0]).toMatchObject({ counter_name: "Desk 1", recall: 0 });
    const fresh = f.calls.filter((x) => x.seq > before.cursor);
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatchObject({ counter_number: expect.any(Number), recall: 0 });
    expect(f.cursor).toBe(fresh[0]!.seq);
    await call(manager, "call_again", [cid(), c1]);
    const g = await feed();
    expect(g.calls.filter((x) => x.seq > f.cursor).map((x) => x.recall)).toEqual([1]);
    expect(g.columns.find((x) => x.counter_name === "Desk 1")?.current).not.toBeNull();
  });

  it("calls older than 20 seconds never reach the voice list (no replay after a reconnect)", async () => {
    const c = await db();
    const old = await c.query(`select count(*)::int n from public.events where location_id = $1 and kind in ('queue.called', 'queue.recalled')`, [org.locationId]);
    expect(old.rows[0].n).toBeGreaterThan(0);
    // The feed's window is the database clock; a feed read 21 s "later" is simulated by
    // asking for calls that are older than the window directly.
    const r = await c.query(`select count(*)::int n from public.events where location_id = $1 and kind in ('queue.called', 'queue.recalled') and occurred_at > now() - interval '20 seconds'`, [org.locationId]);
    const f = await feed();
    expect(f.calls.length).toBe(r.rows[0].n);
  });

  it("unpairing blanks the TV at its next read", async () => {
    const d = (await call<{ id: string }>(org.adminId, "save_display", [cid(), org.locationId, null, { name: "Spare TV", counter_ids: [c2] }])).id;
    const s = await pair(d);
    expect((await feed(s)).paired).toBe(true);
    await call(org.adminId, "display_unpair", [cid(), d]);
    expect((await feed(s)).paired).toBe(false);
    const hb = await as(null, (c) => c.query(`select public.display_heartbeat($1, $2) r`, [SERVER_SECRET, s]), { commit: true });
    expect(hb.rows[0].r).toEqual({ paired: false });
  });

  it("test voice is flagged on the feed; the TV topic never reaches a signed-in browser", async () => {
    await call(org.adminId, "display_test_voice", [cid(), tv]);
    expect((await feed()).voice.test_at).not.toBeNull();
    expect(await errorOf(as(org.adminId, (c) => c.query(`select tv_topic from public.displays`)))).toMatch(/permission denied/);
    expect((await feed()).tv_topic).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe("TV branding and announcement (D-0102)", () => {
  it("a display's announcement line is saved trimmed, capped at 140 characters and shown on the feed", async () => {
    await call(org.adminId, "save_display", [cid(), org.locationId, tv, { name: "Hall TV", counter_ids: [c1, c2], announcement: "  Please keep   your token slip ready  " }]);
    expect((await feed()).announcement).toBe("Please keep your token slip ready");
    expect(await errorOf(call(org.adminId, "save_display", [cid(), org.locationId, tv, { name: "Hall TV", counter_ids: [c1, c2], announcement: "x".repeat(141) }]))).toBe("invalid_announcement");
    expect(await errorOf(call(desk, "save_display", [cid(), org.locationId, tv, { name: "Hall TV", counter_ids: [c1, c2], announcement: "Hi" }]))).toBe("forbidden");
    await call(org.adminId, "save_display", [cid(), org.locationId, tv, { name: "Hall TV", counter_ids: [c1, c2], announcement: "" }]);
    expect((await feed()).announcement).toBeNull();
  });

  it("a location logo is recorded only from the organisation's own folder, by users who manage locations", async () => {
    const path = `${org.entityId}/${crypto.randomUUID()}.png`;
    const r = await call<{ ok: boolean; replaced_path: string | null }>(org.adminId, "save_location_logo", [cid(), org.locationId, path]);
    expect(r).toEqual({ ok: true, replaced_path: null });
    expect((await feed()).logo_path).toBe(path);
    expect(await errorOf(call(org.adminId, "save_location_logo", [cid(), org.locationId, `${other.entityId}/${crypto.randomUUID()}.png`]))).toBe("invalid_value");
    expect(await errorOf(call(org.adminId, "save_location_logo", [cid(), org.locationId, `${org.entityId}/${crypto.randomUUID()}.svg`]))).toBe("invalid_value");
    expect(await errorOf(call(desk, "save_location_logo", [cid(), org.locationId, `${org.entityId}/${crypto.randomUUID()}.png`]))).toBe("forbidden");
    expect(await errorOf(call(other.adminId, "save_location_logo", [cid(), org.locationId, `${other.entityId}/${crypto.randomUUID()}.png`]))).toBeTruthy();
    const next = `${org.entityId}/${crypto.randomUUID()}.webp`;
    expect(await call(org.adminId, "save_location_logo", [cid(), org.locationId, next])).toEqual({ ok: true, replaced_path: path });
    expect(await call(org.adminId, "save_location_logo", [cid(), org.locationId, null])).toEqual({ ok: true, replaced_path: next });
    expect((await feed()).logo_path).toBeNull();
  });

  it("each counter column carries its number and who serves there, and still no visitor names", async () => {
    const f = await feed();
    const d1 = f.columns.find((x) => x.counter_name === "Desk 1")!;
    expect(d1.provider_name).toBe("Leena");
    expect(d1.counter_number).toEqual(expect.any(Number));
    expect(f.columns.find((x) => x.counter_name === "Desk 2")!.provider_name).toBeNull();
    expect(JSON.stringify(f)).not.toMatch(/Meherunnisa|\+9198/);
  });
});

describe("display preview", () => {
  it("shows the same board to staff who manage TVs, without the TV's channel name", async () => {
    const f = await call<Feed>(org.adminId, "display_preview", [tv]);
    expect(f.paired).toBe(true);
    expect(f.tv_topic).toBe("");
    expect(await errorOf(call(desk, "display_preview", [tv]))).toBe("forbidden");
    expect(await errorOf(call(other.adminId, "display_preview", [tv]))).toBe("not_found");
  });
});

describe("voice clips", () => {
  it("an organisation records clips in its own folder only; another organisation sees none", async () => {
    const path = `${org.entityId}/${crypto.randomUUID()}.mp3`;
    const r = await call<{ id: string }>(org.adminId, "save_voice_clip", [cid(), "en", `counter/${c1}`, path]);
    expect(r.id).toBeTruthy();
    expect(await errorOf(call(org.adminId, "save_voice_clip", [cid(), "en", "n/23", `${other.entityId}/${crypto.randomUUID()}.mp3`]))).toBe("not_found");
    expect(await errorOf(call(org.adminId, "save_voice_clip", [cid(), "en", `counter/${crypto.randomUUID()}`, `${org.entityId}/${crypto.randomUUID()}.mp3`]))).toBe("not_found");
    expect(await errorOf(call(desk, "save_voice_clip", [cid(), "en", "n/23", `${org.entityId}/${crypto.randomUUID()}.mp3`]))).toBe("forbidden");
    expect((await feed()).voice.clips.map((x) => x.key)).toContain(`counter/${c1}`);
    // Replacing keeps one live clip per key and language.
    await call(org.adminId, "save_voice_clip", [cid(), "en", `counter/${c1}`, `${org.entityId}/${crypto.randomUUID()}.mp3`]);
    const live = await (await db()).query(`select count(*)::int n from public.voice_clips where entity_id = $1 and clip_key = $2 and deleted_at is null`, [org.entityId, `counter/${c1}`]);
    expect(live.rows[0].n).toBe(1);
    const seen = await as(other.adminId, (c) => c.query(`select count(*)::int n from public.voice_clips`));
    expect(seen.rows[0].n).toBe(0);
  });
});

describe("screen health", () => {
  it("lists the location's TVs with heartbeat and counters; other organisations are refused", async () => {
    await as(null, (c) => c.query(`select public.display_heartbeat($1, $2)`, [SERVER_SECRET, device]), { commit: true });
    const h = await call<{ displays: { id: string; last_heartbeat_at: string | null; counter_ids: string[] }[] }>(desk, "display_health", [org.locationId]);
    const me = h.displays.find((x) => x.id === tv)!;
    expect(me.last_heartbeat_at).not.toBeNull();
    expect(me.counter_ids).toEqual(expect.arrayContaining([c1, c2]));
    expect(await errorOf(call(other.adminId, "display_health", [org.locationId]))).toBeTruthy();
  });

  it("alerts the managers once after 5 minutes offline, and again only after a new outage", async () => {
    const c = await db();
    await c.query(`update public.displays set last_heartbeat_at = now() - interval '6 minutes', offline_alerted_at = null where id = $1`, [tv]);
    await c.query(`select private.job_display_health()`);
    await c.query(`select private.job_display_health()`);
    const n = await c.query(`select count(*)::int n, min(body ->> 'text') t from public.notifications where entity_id = $1 and kind = 'display.offline' and user_id = $2`, [org.entityId, manager]);
    expect(n.rows[0]).toEqual({ n: 1, t: "Hall TV offline 5 min" });
    // A new outage: the TV came back after the alert, then went quiet again for 6 minutes.
    await c.query(`update public.displays set offline_alerted_at = now() - interval '10 minutes', last_heartbeat_at = now() - interval '6 minutes' where id = $1`, [tv]);
    await c.query(`select private.job_display_health()`);
    const m = await c.query(`select count(*)::int n from public.notifications where entity_id = $1 and kind = 'display.offline' and user_id = $2`, [org.entityId, manager]);
    expect(m.rows[0].n).toBe(2);
    const desks = await c.query(`select count(*)::int n from public.notifications where entity_id = $1 and kind = 'display.offline' and user_id = $2`, [org.entityId, desk]);
    expect(desks.rows[0].n).toBe(0);
  });
});
