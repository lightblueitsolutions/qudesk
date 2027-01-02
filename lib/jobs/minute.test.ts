import { describe, expect, it, vi } from "vitest";
import { runMinute, type Alarm, type MinuteDeps } from "./minute";

const alarm = (ids: number[], kind: string, key: string, detail: Record<string, unknown> = {}): Alarm => ({ id: ids[0]!, ids, count: ids.length, kind, key, detail, organisations: null, first_at: "2026-12-26T18:29:00Z" });

function deps(over: Partial<MinuteDeps> = {}, slow: { watch?: number; provision?: boolean } = {}) {
  let clock = Date.parse("2026-12-26T18:30:00Z");
  const d = {
    provision: vi.fn(() => (slow.provision ? new Promise<number>(() => {}) : Promise.resolve(0))),
    consoleMails: vi.fn(async () => 0),
    deletions: vi.fn(async () => 0),
    unusedFiles: vi.fn(async () => 0),
    messages: vi.fn(async () => 0),
    notices: vi.fn(async () => 0),
    signInPageAnswers: vi.fn(async () => true),
    watch: vi.fn(async () => { clock += slow.watch ?? 0; return (slow.watch ? null : []) as Alarm[] | null; }),
    markEmailed: vi.fn(async () => {}),
    send: vi.fn(async () => true),
    now: () => clock,
    wait: vi.fn(async (ms: number) => { clock += ms; }),
    ...over,
  };
  return d;
}

describe("the every-minute job", () => {
  it("prepares new sign-ins and tells the watch whether the sign-in page answered", async () => {
    const d = deps({ provision: vi.fn(async () => 2), signInPageAnswers: vi.fn(async () => false) });
    expect(await runMinute(d)).toEqual({ provisioned: 2, consoleMails: 0, deletions: 0, unusedFiles: 0, messages: 0, notices: 0, signIn: false, database: true, alarms: 0, emailed: 0 });
    expect(d.watch).toHaveBeenCalledWith(false);
    expect(d.send).not.toHaveBeenCalled();
  });

  it("sends one email for the new alarms and marks them only after it was sent", async () => {
    const list = [alarm([7, 9], "job_item", "day_end", { item: "v1" }), alarm([8], "late", "backup")];
    const d = deps({ watch: vi.fn(async () => list) });
    expect(await runMinute(d)).toMatchObject({ alarms: 3, emailed: 3 });
    expect(d.send).toHaveBeenCalledTimes(1);
    expect(d.send).toHaveBeenCalledWith(expect.objectContaining({ subject: "QuDesk: 2 things need attention" }), expect.stringMatching(/^alarms-[0-9a-f]{32}$/));
    expect(d.markEmailed).toHaveBeenCalledWith([7, 9, 8]);
  });

  it("sends no outage email while the database change of this version is still on its way", async () => {
    const d = deps({ watch: vi.fn(async () => "behind" as const) });
    expect(await runMinute(d)).toMatchObject({ database: true, behind: true, emailed: 0 });
    expect(d.watch).toHaveBeenCalledTimes(1);
    expect(d.send).not.toHaveBeenCalled();
  });

  it("keeps the alarms for the next minute when the email did not go", async () => {
    const d = deps({ watch: vi.fn(async () => [alarm([7], "late", "backup")]), send: vi.fn(async () => false) });
    expect(await runMinute(d)).toMatchObject({ alarms: 1, emailed: 0 });
    expect(d.markEmailed).not.toHaveBeenCalled();
  });

  it("a failed provisioning run does not stop the watch", async () => {
    const d = deps({ provision: vi.fn(async () => { throw new Error("x"); }), signInPageAnswers: vi.fn(async () => { throw new Error("x"); }) });
    expect(await runMinute(d)).toMatchObject({ provisioned: 0, signIn: false, database: true });
    expect(d.watch).toHaveBeenCalledWith(false);
  });

  it("sends what waits in the admin console, and a failure there stops nothing", async () => {
    expect(await runMinute(deps({ consoleMails: vi.fn(async () => 3) }))).toMatchObject({ consoleMails: 3, database: true });
    expect(await runMinute(deps({ consoleMails: vi.fn(async () => { throw new Error("x"); }) }))).toMatchObject({ consoleMails: 0, database: true });
  });

  it("emails the notices to staff, and a failure there stops nothing", async () => {
    expect(await runMinute(deps({ notices: vi.fn(async () => 2) }))).toMatchObject({ notices: 2, database: true });
    expect(await runMinute(deps({ notices: vi.fn(async () => { throw new Error("x"); }) }))).toMatchObject({ notices: 0, database: true });
  });

  it("goes on with a deletion, and a failure there stops nothing", async () => {
    expect(await runMinute(deps({ deletions: vi.fn(async () => 2) }))).toMatchObject({ deletions: 2, database: true });
    expect(await runMinute(deps({ deletions: vi.fn(async () => { throw new Error("x"); }) }))).toMatchObject({ deletions: 0, database: true });
  });

  it("sends the automatic messages that are due, and a failure there stops nothing", async () => {
    expect(await runMinute(deps({ messages: vi.fn(async () => 4) }))).toMatchObject({ messages: 4, database: true });
    expect(await runMinute(deps({ messages: vi.fn(async () => { throw new Error("x"); }) }))).toMatchObject({ messages: 0, database: true });
  });

  it("a short database pause sends nothing", async () => {
    let n = 0;
    const d = deps({ watch: vi.fn(async () => (++n < 4 ? null : [])) });
    expect(await runMinute(d)).toMatchObject({ database: true, emailed: 0 });
    expect(d.send).not.toHaveBeenCalled();
  });

  it("a database that stays silent for over 4 minutes is one email, the same one for every minute of that outage", async () => {
    const d = deps({ watch: vi.fn(async () => null) });
    expect(await runMinute(d)).toMatchObject({ database: false });
    expect(d.send).toHaveBeenCalledTimes(1);
    expect(d.send).toHaveBeenCalledWith(expect.objectContaining({ subject: "QuDesk: the database does not answer" }), "database-silent-2026-12-26-3");
    expect(d.markEmailed).not.toHaveBeenCalled();
  });

  it("sends that email before the run is stopped at 300 seconds, even when every call hangs", async () => {
    const d = deps({}, { watch: 10_000, provision: true });
    const started = d.now();
    let sentAfter = 0;
    d.send = vi.fn(async () => { sentAfter = d.now() - started; return true; });
    expect(await runMinute(d)).toMatchObject({ database: false, provisioned: 0 });
    expect(sentAfter).toBeGreaterThan(230_000);
    expect(sentAfter).toBeLessThan(280_000);
    expect(d.now() - started).toBeLessThan(290_000);
  });

  it("keeps the email key short however many alarms there are", async () => {
    const d = deps({ watch: vi.fn(async () => [alarm(Array.from({ length: 5000 }, (_, i) => 12_000 + i), "job_item", "retention")]) });
    expect(await runMinute(d)).toMatchObject({ emailed: 5000 });
    expect((d.send as ReturnType<typeof vi.fn>).mock.calls[0]![1].length).toBeLessThan(256);
  });
});
