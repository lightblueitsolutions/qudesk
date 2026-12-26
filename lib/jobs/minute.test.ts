import { describe, expect, it, vi } from "vitest";
import { runMinute, type Alarm, type MinuteDeps } from "./minute";

const alarm = (id: number, kind: string, key: string, detail: Record<string, unknown> = {}): Alarm => ({ id, kind, key, detail, first_at: "2026-12-26T18:29:00Z", times: 1 });

function deps(over: Partial<MinuteDeps> = {}) {
  let clock = Date.parse("2026-12-26T18:30:00Z");
  const d = {
    provision: vi.fn(async () => 0),
    signInPageAnswers: vi.fn(async () => true),
    watch: vi.fn(async () => [] as Alarm[] | null),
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
    expect(await runMinute(d)).toEqual({ provisioned: 2, signIn: false, database: true, alarms: 0, emailed: 0 });
    expect(d.watch).toHaveBeenCalledWith(false);
    expect(d.send).not.toHaveBeenCalled();
  });

  it("sends one email for the new alarms and marks them only after it was sent", async () => {
    const list = [alarm(7, "job_item", "day_end:v1", { job: "day_end", item: "v1", organisation: "1234567890" }), alarm(8, "late", "backup")];
    const d = deps({ watch: vi.fn(async () => list) });
    expect(await runMinute(d)).toMatchObject({ alarms: 2, emailed: 2 });
    expect(d.send).toHaveBeenCalledTimes(1);
    expect(d.send).toHaveBeenCalledWith(expect.objectContaining({ subject: "QuDesk: 2 things need attention" }), "alarms-7-8");
    expect(d.markEmailed).toHaveBeenCalledWith([7, 8]);
  });

  it("keeps the alarms for the next minute when the email did not go", async () => {
    const d = deps({ watch: vi.fn(async () => [alarm(7, "late", "backup")]), send: vi.fn(async () => false) });
    expect(await runMinute(d)).toMatchObject({ alarms: 1, emailed: 0 });
    expect(d.markEmailed).not.toHaveBeenCalled();
  });

  it("a failed provisioning run does not stop the watch", async () => {
    const d = deps({ provision: vi.fn(async () => { throw new Error("x"); }), signInPageAnswers: vi.fn(async () => { throw new Error("x"); }) });
    expect(await runMinute(d)).toMatchObject({ provisioned: 0, signIn: false, database: true });
    expect(d.watch).toHaveBeenCalledWith(false);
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
});
