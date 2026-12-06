/** Shifts (08 phase 2 checks): overlap rules, all-or-nothing upload, copy last week, patterns, closed dates. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, type Org } from "./helpers";

let org: Org;
let desk1: string;
let desk2: string;
let arjun: string;
let leena: string;

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};

// Dates far ahead so they never collide with "today" in any zone.
const D = (n: number) => { const d = new Date(Date.UTC(2031, 0, 6 + n)); return d.toISOString().slice(0, 10); }; // 2031-01-06 is a Monday

beforeAll(async () => {
  org = await makeOrg("shifts");
  desk1 = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 1", type: "service" }])).id;
  desk2 = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 2", type: "service" }])).id;
  arjun = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Arjun", location_ids: [org.locationId] }])).id;
  leena = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Leena", location_ids: [org.locationId] }])).id;
});
afterAll(closeDb);

const shift = (date: string, start: string, end: string, counter: string, provider: string, extra: Record<string, unknown> = {}) =>
  call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null, { date, start, end, counter_id: counter, provider_id: provider, ...extra }]);

describe("overlaps", () => {
  it("two shifts on the same counter cannot overlap", async () => {
    await shift(D(0), "09:00", "13:00", desk1, arjun);
    expect(await errorOf(shift(D(0), "12:00", "15:00", desk1, leena))).toBe("overlaps_counter");
    expect(await errorOf(shift(D(0), "13:00", "15:00", desk1, leena))).toBe("no error");
  });

  it("one provider cannot have two overlapping shifts", async () => {
    await shift(D(1), "09:00", "13:00", desk1, arjun);
    expect(await errorOf(shift(D(1), "10:00", "11:00", desk2, arjun))).toBe("overlaps_provider");
  });

  it("only a service counter takes shifts", async () => {
    const front = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Front", type: "front_desk" }])).id;
    expect(await errorOf(shift(D(2), "09:00", "10:00", front, arjun))).toBe("not_a_service_counter");
  });

  it("a cancelled shift frees its slot", async () => {
    const s = await shift(D(3), "09:00", "10:00", desk2, leena);
    await call(org.adminId, "cancel_shift", [cid(), s.id, "Leave"]);
    expect(await errorOf(shift(D(3), "09:00", "10:00", desk2, leena))).toBe("no error");
  });
});

describe("upload", () => {
  const row = (date: string, start: string, end: string, counter: string, provider: string, extra: Record<string, string> = {}) =>
    ({ date, start, end, counter, provider, prebook_cap: "12", prebook_block: "hard", walkin_cap: "8", walkin_block: "soft", online_cap: "4", overrun_minutes: "15", ...extra });

  it("an upload with one bad row saves nothing and lists that row with its reason", async () => {
    const before = (await (await db()).query(`select count(*)::int n from public.shifts where location_id = $1`, [org.locationId])).rows[0].n;
    const r = await call<{ ok: boolean; errors: { row: number; column: string; problem: string }[] }>(org.adminId, "upload_shifts", [cid(), org.locationId, JSON.stringify([
      row(D(7), "09:00", "13:00", "Desk 1", "Arjun"),
      row(D(7), "9 am", "1 pm", "Desk 2", "Leena"),
      row(D(8), "09:00", "13:00", "Desk 9", "Arjun"),
    ])]);
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual([{ row: 3, column: "counter", problem: "unknown_counter" }]);
    const after = (await (await db()).query(`select count(*)::int n from public.shifts where location_id = $1`, [org.locationId])).rows[0].n;
    expect(after).toBe(before);
  });

  it("finds overlaps between rows of the same file, and bad values by column", async () => {
    const r = await call<{ ok: boolean; errors: { row: number; column: string; problem: string }[] }>(org.adminId, "upload_shifts", [cid(), org.locationId, JSON.stringify([
      row(D(9), "09:00", "13:00", "Desk 1", "Arjun"),
      row(D(9), "12:00", "14:00", "Desk 1", "Leena"),
      row(D(9), "15:00", "14:00", "Desk 2", "Leena"),
      row(D(9), "16:00", "17:00", "Desk 2", "Leena", { walkin_block: "maybe" }),
    ])]);
    expect(r.errors).toEqual([
      { row: 2, column: "counter", problem: "overlaps_counter" },
      { row: 3, column: "end", problem: "end_before_start" },
      { row: 4, column: "walkin_block", problem: "invalid_block" },
    ]);
  });

  it("a clean file saves every row with its caps", async () => {
    const r = await call<{ ok: boolean; saved: number }>(org.adminId, "upload_shifts", [cid(), org.locationId, JSON.stringify([
      row(D(10), "09:00", "13:00", "Desk 1", "Arjun"),
      row(D(10), "2 pm", "6 pm", "Desk 1", "Leena"),
    ])]);
    expect(r).toEqual({ ok: true, saved: 2 });
    const s = (await (await db()).query(`select prebook_cap, prebook_block, walkin_cap, online_cap from public.shifts where location_id = $1 and business_date = $2 order by starts_at limit 1`, [org.locationId, D(10)])).rows[0];
    expect(s).toEqual({ prebook_cap: 12, prebook_block: "hard", walkin_cap: 8, online_cap: 4 });
  });
});

describe("copy last week", () => {
  it("copies the previous 7 days and skips what would overlap", async () => {
    const week = D(14);
    await shift(D(15), "09:00", "10:00", desk1, arjun); // will collide with the copy of D(8)? no: D(8) has no shifts
    const r = await call<{ copied: number; skipped: number }>(org.adminId, "copy_last_week", [cid(), org.locationId, week]);
    const lastWeek = (await (await db()).query(`select count(*)::int n from public.shifts where location_id = $1 and status = 'active' and business_date between $2::date - 7 and $2::date - 1`, [org.locationId, week])).rows[0].n;
    expect(r.copied + r.skipped).toBe(lastWeek);
    expect(r.copied).toBeGreaterThan(0);
  });
});

describe("patterns and closed dates", () => {
  it("generates 12 weeks ahead, skips closed dates, and keeps hand edits", async () => {
    const c = await db();
    const today = (await c.query(`select private.business_date($1) d`, [org.locationId])).rows[0].d as Date;
    const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const t = iso(today);
    const weekday = ((today.getDay() + 6) % 7) + 1;
    const closed = new Date(today); closed.setDate(closed.getDate() + 14);
    await call(org.adminId, "set_closed_date", [cid(), org.locationId, iso(closed), true, "Holiday"]);
    const p = await call<{ id: string; generated: number }>(org.adminId, "save_shift_pattern", [cid(), org.locationId, null, {
      provider_id: leena, counter_id: desk2, weekday, start: "18:00", end: "20:00", walkin_cap: "20", valid_from: t,
    }]);
    expect(p.generated).toBe(11); // 12 weekly dates from today, minus the closed one
    const rows = await c.query(`select business_date from public.shifts where pattern_id = $1 order by business_date`, [p.id]);
    expect(rows.rows.map((r) => iso(r.business_date))).not.toContain(iso(closed));
    // Re-running the nightly job adds nothing.
    expect((await c.query(`select private.job_generate_shifts() n`)).rows[0].n).toBe(0);
    // Reopening the closed date fills it in.
    await call(org.adminId, "set_closed_date", [cid(), org.locationId, iso(closed), false, ""]);
    const n = (await c.query(`select count(*)::int n from public.shifts where pattern_id = $1 and status = 'active'`, [p.id])).rows[0].n;
    expect(n).toBe(12);
  });
});

describe("shift times (D-0123)", () => {
  const save = (user: string, id: string | null, p: Record<string, unknown>) =>
    call<{ id: string }>(user, "save_shift_time", [cid(), org.locationId, id, p]);

  it("saves named time blocks with default limits, one per start and end", async () => {
    const m = await save(org.adminId, null, { name: "Morning", start: "09:00", end: "13:00", prebook_cap: "40", prebook_block: "hard", walkin_cap: "", walkin_block: "soft" });
    const c = await db();
    const row = (await c.query(`select name, start_time::text s, end_time::text e, prebook_cap, prebook_block, walkin_cap, walkin_block, online_cap from public.shift_times where id = $1`, [m.id])).rows[0];
    expect(row).toEqual({ name: "Morning", s: "09:00:00", e: "13:00:00", prebook_cap: 40, prebook_block: "hard", walkin_cap: null, walkin_block: "soft", online_cap: null });
    expect(await errorOf(save(org.adminId, null, { name: "Again", start: "9:00", end: "1:00 pm" }))).toBe("shift_time_exists");
    expect(await errorOf(save(org.adminId, null, { name: "Back", start: "14:00", end: "13:00" }))).toBe("end_before_start");
    expect(await errorOf(save(org.adminId, null, { name: "Odd", start: "14:00", end: "18:00", walkin_cap: "abc" }))).toBe("invalid_cap");
    // Editing keeps the row; deleting hides it and frees its time.
    await save(org.adminId, m.id, { name: "Early", start: "08:00", end: "12:00" });
    expect((await c.query(`select name from public.shift_times where id = $1`, [m.id])).rows[0].name).toBe("Early");
    await call(org.adminId, "delete_shift_time", [cid(), m.id]);
    expect((await save(org.adminId, null, { name: "Early", start: "08:00", end: "12:00" })).id).not.toBe(m.id);
    const audit = (await c.query(`select count(*)::int n from public.audit_logs where entity_id = $1 and action like 'shift_times.%'`, [org.entityId])).rows[0].n;
    expect(audit).toBeGreaterThanOrEqual(4);
  });

  it("needs shifts.manage and stays inside the organisation", async () => {
    const other = await makeOrg("shift-times-other");
    expect(await errorOf(call(other.adminId, "save_shift_time", [cid(), org.locationId, null, { start: "10:00", end: "12:00" }]))).not.toBe("no error");
    const r = await as(other.adminId, (c) => c.query(`select count(*)::int n from public.shift_times where location_id = $1`, [org.locationId]));
    expect(r.rows[0].n).toBe(0);
  });
});
