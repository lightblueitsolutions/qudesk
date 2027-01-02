import { formatWhen, type ClockSettings } from "@/lib/time/clock";
import { EVENTS } from "./events";

/** One notice that waits to be emailed, as public.job_notice_mails hands it out. */
export interface NoticeMail { id: string; to: string; kind: string; text: string | null; link: string | null; at: string; zone: string; organisation: string; /** Who helps at the organisation: name, phone, email. */ support?: string | null }
type Send = (m: { to: string; subject: string; text: string; idempotencyKey: string }) => Promise<boolean>;

export function noticeMail(n: NoticeMail, base: string | null, clock: ClockSettings) {
  const event = EVENTS.find((e) => e.key === n.kind);
  const where = base && n.link ? `\n\nOpen it: ${new URL(n.link, base)}` : "";
  return {
    to: n.to,
    subject: `QuDesk: ${event?.subject ?? "a new notice"}`,
    text: `${n.text ?? event?.subject ?? ""}\n${formatWhen(n.at, { ...clock, timeZone: n.zone })}, ${n.organisation}\n\n${event?.advice ?? ""}${where}\n\n${n.support ? `Need help? ${n.support}\n\n` : ""}QuDesk`,
    // The same notice never goes out twice, even when the sender stopped before it could write down that it went.
    idempotencyKey: `notice-${n.id}`,
  };
}

/** Emails the notices that wait. One that was refused is given out once more a minute later (standard §11.6). */
export async function sendNoticeMails(d: { take: () => Promise<NoticeMail[]>; send: Send; done: (sent: string[], failed: string[]) => Promise<void>; base: string | null; clock: ClockSettings }): Promise<number> {
  const due = await d.take();
  const sent: string[] = [], failed: string[] = [];
  // One after the other: the email company takes only a few a second.
  for (const n of due) ((await d.send(noticeMail(n, d.base, d.clock)).catch(() => false)) ? sent : failed).push(n.id);
  if (due.length) await d.done(sent, failed);
  return sent.length;
}
