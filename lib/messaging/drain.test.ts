import { describe, expect, it, vi } from "vitest";
import type { MessagingAdapter, SendResult } from "./adapter";
import type { OutboxRow } from "./compose";
import { drainOutbox, type DrainDeps, type Report } from "./drain";

const row = (id: string, over: Partial<OutboxRow> = {}): OutboxRow => ({
  id, attempt: 1, entity_id: "e1", kind: "token_issued", channel: "sms", language: "en", to: "+919810000001",
  values: { organisation: "Demo", location: "Main", token: "L-1", provider: "Leena", time_zone: "Asia/Kolkata" },
  body: null, provider_template_id: "t1", labels: { organisation: null, location: null }, ...over,
});

/** A line of messages, a sender that notes whom it wrote to, and the answers it reported. */
function line(rows: OutboxRow[], send: (to: string) => Promise<SendResult> = async () => ({ ok: true, id: "pm" }), over: Partial<DrainDeps> = {}) {
  let clock = 0;
  const waiting = [...rows];
  const sentTo: string[] = [];
  const reports: Report[] = [];
  const adapter: MessagingAdapter = { send: async (m) => { sentTo.push(m.to); return send(m.to); } };
  const deps: DrainDeps = {
    take: async (n) => waiting.splice(0, n),
    adapter: vi.fn(async () => adapter),
    report: async (r) => { reports.push(r); return true; },
    warn: () => {},
    now: () => clock,
    wait: async (ms) => { clock += ms; },
    ...over,
  };
  return { deps, sentTo, reports, tick: (ms: number) => { clock += ms; } };
}
const many = (n: number) => Array.from({ length: n }, (_, i) => row(`m${i}`, { to: `+9198100${String(i).padStart(5, "0")}` }));

describe("sending what is due", () => {
  it("goes on until the line is empty: 200 bookings of one list go out in one run, each once", async () => {
    const l = line(many(200));
    expect(await drainOutbox(l.deps)).toEqual({ sent: 200, failed: 0 });
    expect(new Set(l.sentTo).size).toBe(200);
    expect(l.sentTo).toHaveLength(200);
    expect(l.reports.every((r) => r.ok && r.attempt === 1 && r.providerId === "pm")).toBe(true);
  });

  it("writes to at most 8 at the same time", async () => {
    let now = 0, most = 0;
    const l = line(many(40), async () => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 1)); now--; return { ok: true, id: null }; });
    await drainOutbox(l.deps);
    expect(most).toBe(8);
  });

  it("takes nothing new after its time is over, so that nothing stays taken when the server stops it", async () => {
    const l = line(many(200));
    l.deps.adapter = vi.fn(async () => ({ send: async () => { l.tick(1_000); return { ok: true as const, id: null }; } }));
    const r = await drainOutbox(l.deps);
    expect(r.sent).toBeGreaterThan(0);
    expect(r.sent).toBeLessThan(200);
    expect(l.reports).toHaveLength(r.sent);
  });

  it("one message that breaks the sender is reported alone, and the others go out", async () => {
    const l = line(many(5), async (to) => { if (to.endsWith("2")) throw new Error("boom"); return { ok: true, id: null }; });
    expect(await drainOutbox(l.deps)).toEqual({ sent: 4, failed: 1 });
    expect(l.reports.find((r) => !r.ok)).toMatchObject({ id: "m2", error: "sender_error", retry: true });
  });

  it("passes on that a message can never succeed", async () => {
    const l = line([row("a")], async () => ({ ok: false, error: "whatsapp_400", retry: false }));
    expect(await drainOutbox(l.deps)).toEqual({ sent: 0, failed: 1 });
    expect(l.reports).toEqual([{ id: "a", attempt: 1, ok: false, providerId: null, error: "whatsapp_400", retry: false }]);
  });

  it("asks for each connection once, and a connection that cannot be read is tried again later", async () => {
    const l = line(many(3));
    l.deps.adapter = vi.fn(async () => null);
    expect(await drainOutbox(l.deps)).toEqual({ sent: 0, failed: 3 });
    expect(l.deps.adapter).toHaveBeenCalledTimes(1);
    expect(l.reports[0]).toMatchObject({ error: "no_adapter", retry: true });
  });

  it("says it again when the database did not hear that a message was sent: otherwise it goes out twice", async () => {
    let n = 0;
    const l = line([row("a")]);
    l.deps.report = vi.fn(async () => ++n === 3);
    expect(await drainOutbox(l.deps)).toEqual({ sent: 1, failed: 0 });
    expect(l.deps.report).toHaveBeenCalledTimes(3);
  });

  it("a database that does not answer sends nothing", async () => {
    const l = line([], undefined, { take: async () => null });
    expect(await drainOutbox(l.deps)).toEqual({ sent: 0, failed: 0 });
  });
});
