/** Many people at once in one branch: nobody sees a database error (D-0304). */
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cid, closeDb, makeUser, signedIn } from "./helpers";
import { call, one, openBranch, rows, type OpenBranch, type Token } from "./open-branch";

const PEOPLE = 48;
const EXTRA = 8;
const ROUNDS = 20;
let b: OpenBranch;
let s1: string;
let s2: string;
let claims: string[];
const lines: Client[] = [];

beforeAll(async () => {
  b = await openBranch("busy");
  s1 = await b.shift(b.c1, b.leena, -60, 240);
  s2 = await b.shift(b.c2, b.arjun, -60, 240);
  const second = await makeUser(b.org, "branch_manager");
  claims = [];
  for (const u of [b.org.adminId, b.manager, second]) claims.push(JSON.stringify(await signedIn(u)));
  for (let i = 0; i < PEOPLE + EXTRA; i++) {
    const c = new Client({ connectionString: process.env.QD_TEST_DATABASE_URL });
    await c.connect();
    lines.push(c);
  }
}, 60_000);
afterAll(async () => { await Promise.all(lines.map((c) => c.end())); await closeDb(); });

/** One action as the server sends it: its own transaction. Answers "ok" or the error. */
async function send(i: number, fn: string, args: unknown[]): Promise<string> {
  const c = lines[i]!;
  const ph = args.map((_, k) => `$${k + 1}`).join(", ");
  try {
    await c.query("begin");
    if (!fn.startsWith("private.")) {
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [claims[i % claims.length]]);
      await c.query("set local role authenticated");
    }
    await c.query(`select ${fn.includes(".") ? fn : `public.${fn}`}(${ph})`, args);
    await c.query("commit");
    return "ok";
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    return `${fn}: ${(e as { code?: string }).code} ${(e as Error).message}`;
  }
}

/** Booked visitors who arrive, cancel, and whose double names are joined, all in the same second; and two presses of Finish. */
async function booked(round: number): Promise<[string, unknown[]][]> {
  const contact = await one<{ id: string }>(`insert into public.contacts (entity_id, phone_e164) values ($1, $2) returning id`, [b.org.entityId, `+9198250${String(round).padStart(5, "0")}`]);
  const person = async (name: string) => (await one<{ id: string }>(`insert into public.persons (entity_id, contact_id, name) values ($1, $2, $3) returning id`, [b.org.entityId, contact.id, name])).id;
  const keep = await person("Keep");
  const out: [string, unknown[]][] = [["finish_visitor", [cid(), b.c1, null]], ["finish_visitor", [cid(), b.c2, null]]];
  for (const k of [0, 1, 2]) {
    const drop = await person(`Double ${k}`);
    const bk = await one<{ id: string }>(`insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year, source_kind)
      select s.entity_id, s.location_id, $2, s.id, s.provider_id, s.business_date, s.starts_at, $3, 2026, 'counter' from public.shifts s where id = $1 returning id`, [k % 2 ? s2 : s1, drop, `BUSY-${round}-${k}`]);
    out.push([k === 2 ? "cancel_booking" : "check_in", [cid(), bk.id, k === 2 ? "Test" : {}]], ["merge_persons", [cid(), keep, drop]]);
  }
  return out;
}

describe("a busy branch", () => {
  it(`${PEOPLE} and more different actions at once, ${ROUNDS} times: every answer is a result or a plain refusal`, async () => {
    const faults: string[] = [];
    let done = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const t: Token[] = [];
      for (let k = 0; k < 6; k++) t.push(await b.walkIn(k % 2 ? s2 : s1, `Round ${round}`));
      const v = t.map((x) => x.visit_id);
      const e = t.map((x) => x.queue_entry_id);
      const order = await call<{ order_id: string }>(b.org.adminId, "create_order", [cid(), b.pipeline, v[0], b.jobs]);
      const last = await one<{ id: string }>(`select id from public.events where visit_id = $1 order by seq desc limit 1`, [v[5]]);
      const walk = (s: string, n: number) => ["walk_in", [cid(), { shift_id: s, phone: `+9198240${String(round * 100 + n).padStart(5, "0")}`, name: "Busy", source_counter_id: b.front }]] as const;
      const one8 = (c: string, other: string, x: number, y: number) => [
        ["call_next", [cid(), c]], ["call_token", [cid(), c, e[x]]], ["call_again", [cid(), c]], ["direct_token", [cid(), c, null]],
        ["transfer", [cid(), e[x], other, {}]], ["transfer", [cid(), e[y], other, {}]], ["call_next", [cid(), c]], ["move_back_and_call_next", [cid(), c]],
      ] as const;
      const actions = [
        ...one8(b.c1, s2, 0, 2), ...one8(b.c2, s1, 1, 3),
        ...[0, 1, 2, 3].flatMap((k) => [["tap", [cid(), b.stop, v[k]]], ["create_order", [cid(), b.pipeline, v[k], b.jobs]], ["checkout", [cid(), v[k], null]], ["set_headcount", [cid(), v[k], 2]]] as const),
        ["advance_order", [cid(), order.order_id, b.jobs]], ["advance_order", [cid(), order.order_id, b.jobs]], ["mark_returning", [cid(), v[0], b.stop, null]], ["mark_returning", [cid(), v[1], b.stop, null]],
        ["undo_event", [cid(), last.id]], ["correct_event", [cid(), last.id, "Test reason"]], ["checkout", [cid(), v[4], null]], ["checkout", [cid(), v[5], null]],
        walk(s1, 1), walk(s1, 2), walk(s2, 1), walk(s2, 3), walk(s1, 4),
        ...(await booked(round)),
        ["private.job_day_end", []], ["private.job_idle_checkout", []], ["counter_view", [b.c1]],
      ] as unknown as [string, unknown[]][];
      expect(actions.length).toBe(PEOPLE + EXTRA);
      const out = await Promise.all(actions.map(([fn, args], i) => send((i * 9) % (PEOPLE + EXTRA), fn, args)));
      done += out.filter((x) => x === "ok").length;
      faults.push(...out.filter((x) => x !== "ok" && !/P0001 QD:/.test(x)));
      // Nobody is with two visitors at once.
      const twice = await rows(`select called_by_counter_id from public.queue_entries where location_id = $1 and closed_at is null and state in ('called', 'in_service')
        group by 1 having count(*) > 1`, [b.org.locationId]);
      expect(twice).toEqual([]);
    }
    expect(faults).toEqual([]);
    expect(done).toBeGreaterThan(ROUNDS * 15);
  }, 120_000);

  it("joining two names waits its turn before it holds a person, so it never stands in the way of an arrival", async () => {
    const contact = await one<{ id: string }>(`insert into public.contacts (entity_id, phone_e164) values ($1, '+919826099999') returning id`, [b.org.entityId]);
    const [keep, drop] = await rows<{ id: string }>(`insert into public.persons (entity_id, contact_id, name) values ($1, $2, 'Keep'), ($1, $2, 'Double') returning id`, [b.org.entityId, contact.id]);
    await rows(`insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year, source_kind)
      select s.entity_id, s.location_id, $2, s.id, s.provider_id, s.business_date, s.starts_at, 'BUSY-MERGE', 2026, 'counter' from public.shifts s where id = $1`, [s1, drop!.id]);
    const arrival = lines[0]!;
    await arrival.query("begin");
    await arrival.query(`select private.lock_branch($1)`, [b.org.locationId]);
    const merge = send(3, "merge_persons", [cid(), keep!.id, drop!.id]);
    expect(await Promise.race([merge, new Promise((done) => setTimeout(() => done("still waits"), 300))])).toBe("still waits");
    await arrival.query(`select 1 from public.persons where id = any ($1) for update nowait`, [[keep!.id, drop!.id]]);
    await arrival.query("commit");
    expect(await merge).toBe("ok");
  });

  it("the queue rebuilt from the history is the queue on the screen", async () => {
    const cols = `state, sort_key::text, recall_count, label, moveback_cycles`;
    const rebuilt = await rows(`select queue_entry_id id, ${cols} from private.project_queue_entries($1, $2) order by 1`, [b.org.locationId, b.today]);
    const cached = await rows(`select id, ${cols} from public.queue_entries where location_id = $1 order by 1`, [b.org.locationId]);
    expect(rebuilt).toEqual(cached);
  });
});
