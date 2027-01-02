import type { MessagingAdapter, SendResult } from "./adapter";
import { composeMessage, type OutboxRow } from "./compose";

/**
 * The run of the sender (06 §5, D-0440): takes due messages in small lots until none is left, sends
 * each through the organisation's own connection and reports it. Every message stands alone: one that
 * breaks does not hold up the others. The database gives a message to one sender only, and takes it
 * back when that sender stays silent for 5 minutes, so a run must end well before that.
 */
export interface Report { id: string; attempt: number; ok: boolean; providerId: string | null; error: string | null; retry: boolean }

export interface DrainDeps {
  /** Up to `limit` due messages, now taken by this run. Null when the database did not answer. */
  take: (limit: number) => Promise<OutboxRow[] | null>;
  adapter: (entityId: string, channel: OutboxRow["channel"]) => Promise<MessagingAdapter | null>;
  /** False when the database did not hear it. */
  report: (r: Report) => Promise<boolean>;
  warn: (text: string) => void;
  now: () => number;
  wait: (ms: number) => Promise<void>;
}

const LOT = 24;
const AT_ONCE = 8;
/** No new lot after this. A lot takes 30 seconds at the worst: 3 rounds of the adapter's 10-second limit. */
const TAKE_MS = 45_000;

export async function drainOutbox(d: DrainDeps): Promise<{ sent: number; failed: number }> {
  const until = d.now() + TAKE_MS;
  const adapters = new Map<string, Promise<MessagingAdapter | null>>();
  const adapterOf = (row: OutboxRow) => {
    const key = `${row.entity_id}:${row.channel}`;
    if (!adapters.has(key)) adapters.set(key, d.adapter(row.entity_id, row.channel).catch(() => null));
    return adapters.get(key)!;
  };
  let sent = 0;
  let failed = 0;

  async function one(row: OutboxRow) {
    let r: SendResult;
    try {
      const adapter = await adapterOf(row);
      r = adapter ? await adapter.send(composeMessage(row)) : { ok: false, error: "no_adapter", retry: true };
    } catch {
      r = { ok: false, error: "sender_error", retry: true };
    }
    if (r.ok) sent++;
    else {
      failed++;
      d.warn(`outbox ${row.id} ${row.kind} not sent: ${r.error}`);
    }
    const report: Report = r.ok
      ? { id: row.id, attempt: row.attempt, ok: true, providerId: r.id, error: null, retry: false }
      : { id: row.id, attempt: row.attempt, ok: false, providerId: null, error: r.error, retry: r.retry };
    // An unheard "sent" would send the message a second time in 5 minutes.
    for (let i = 0; i < 4; i++) {
      if (await d.report(report).catch(() => false)) return;
      await d.wait(500 * (i + 1));
    }
    d.warn(`outbox ${row.id} ${row.kind} not recorded`);
  }

  while (d.now() < until) {
    const lot = await d.take(LOT);
    if (!lot?.length) break;
    const queue = [...lot];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let row = queue.shift(); row; row = queue.shift()) await one(row);
    }));
  }
  return { sent, failed };
}
