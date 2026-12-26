import { createHash } from "node:crypto";
import { describeUserAgent } from "@/lib/format/user-agent";
import { DEFAULT_CLOCK, formatWhen } from "@/lib/time/clock";
import type { Deps } from "./context";

/** §24.4: the subject carries the code, so it can be read without opening the message. */
export const codeEmail = (to: string, code: string) => ({
  to,
  subject: `Admin console sign-in code: ${code}`,
  text: `Your code for the admin console is ${code}.\n\nIt works once, for 10 minutes. Nobody will ever ask you for it. If you are not signing in now, somebody knows your password: change it.`,
});

interface Notice { id: number; kind: string; at: string; detail: { locked?: string[]; step?: string; who?: string | null; ip?: string; device?: string } }
const WHAT: Record<string, [string, string]> = {
  lock: ["sign-in closed for 30 minutes", "There were 5 wrong tries, so the admin console is closed for 30 minutes for that name or address."],
  backup_code_used: ["a backup code was used", "A Product Admin signed in, or confirmed a change, with a backup code instead of the authenticator app."],
  codes_replaced: ["new backup codes were made", "A Product Admin made new backup codes. The old ones no longer work."],
  app_replaced: ["an authenticator app was changed", "A Product Admin changed the authenticator app they sign in with."],
  password_changed: ["a password was changed", "A Product Admin changed their password."],
  admin_added: ["a Product Admin was added", "Somebody was added in the database and can now set up their sign-in."],
  admin_reset: ["a Product Admin starts again", "A Product Admin's sign-in was ended, and they were given a code to set it up again."],
  admin_removed: ["a Product Admin was removed", "Somebody can no longer sign in to the admin console."],
};

/** How far the wrong tries got, and what to do about it. */
const FAR: Record<string, string> = {
  details: "Nothing was opened.",
  set_up: "They were tries of a set-up code. Nothing was opened.",
  app: "The email, Product ID and password were right, the code of the app was not. Nothing was opened. If this was not you, change your password now.",
  email: "Everything was right except the emailed code. Nothing was opened. If this was not you, change your password and your authenticator app now.",
  confirm: "They were wrong codes for a change, typed by somebody who was signed in. That person is signed out now. If this was not you, change your password now.",
};

export function noticeEmail(notices: Notice[]): { subject: string; text: string } {
  const parts = notices.map((n) => {
    const [, means] = WHAT[n.kind] ?? ["", `Something changed (${n.kind}).`];
    const from = n.detail.ip ? ` From the address ${n.detail.ip}, ${describeUserAgent(n.detail.device)}.` : "";
    const who = n.detail.who ? ` Product Admin: ${n.detail.who}.` : "";
    return `${formatWhen(n.at, DEFAULT_CLOCK)}: ${means}${n.kind === "lock" && n.detail.step ? ` ${FAR[n.detail.step] ?? ""}` : ""}${who}${from}`;
  });
  const first = WHAT[notices[0]!.kind]?.[0] ?? "something changed";
  return {
    subject: notices.length === 1 ? `Admin console: ${first}` : `Admin console: ${notices.length} messages`,
    text: `${parts.join("\n\n")}\n\nIf you don't know why this happened, open Console activity and speak to the other Product Admins at once.`,
  };
}

/** Emails every Product Admin what is waiting. Runs after an answer of the console and once a minute. */
export async function sendNotices(d: Pick<Deps, "rpc" | "sendEmail">): Promise<number> {
  const from = { ip: "", device: "" };
  const due = await d.rpc<{ to: string[]; notices: Notice[] }>("console_mails_due", {}, from);
  if (!due.notices.length || !due.to.length) return 0;
  const ids = due.notices.map((n) => n.id);
  const mail = noticeEmail(due.notices);
  const sent = await Promise.all(due.to.map((to) =>
    d.sendEmail({ to, ...mail, idempotencyKey: `console-${createHash("sha256").update(`${to} ${ids.join()}`).digest("hex").slice(0, 32)}` })));
  // When nobody got it, it is tried again in a minute.
  if (!sent.some(Boolean)) return 0;
  await d.rpc("console_mails_sent", { p_ids: ids, p_refused: sent.filter((ok) => !ok).length }, from);
  return ids.length;
}
