import { describe, expect, it } from "vitest";
import { alarmEmail } from "./alarm-email";
import type { Alarm } from "./minute";

const alarm = (kind: string, key: string, detail: Record<string, unknown> = {}, organisations: string[] | null = null, count = 1): Alarm =>
  ({ id: 12, ids: [12], count, kind, key, detail, organisations, first_at: "2026-12-26T18:29:00Z" });

describe("the alarm email", () => {
  it.each<[Alarm, string, RegExp]>([
    [alarm("late", "sign_in_page"), "QuDesk: the sign-in page does not answer", /did not answer for 5 minutes/],
    [alarm("late", "backup"), "QuDesk: last night's backup is missing", /36 hours/],
    [alarm("files_missing", "uploads", { count: 1 }), "QuDesk: an uploaded file is lost", /Everything else is in the backup/],
    [alarm("late", "cron:qudesk-retention"), "QuDesk: the nightly cleaning is late", /has not run/],
    [alarm("job", "qudesk-audit-check"), "QuDesk: the nightly tamper check failed", /Nothing else stopped/],
    [alarm("job", "day_end"), "QuDesk: the nightly close failed", /tried again/],
    [alarm("job_item", "day_end", { item: "v1" }, ["1234567890"]), "QuDesk: the nightly close skipped one record", /company 1234567890.*\(v1\).*everyone else/is],
    [alarm("job_item", "retention", { item: "c1" }, ["1", "2", "3", "4", "5", "6", "7"], 300), "QuDesk: the nightly cleaning skipped 300 records", /300 records of companies 1, 2, 3, 4, 5 and 2 more/],
    [alarm("messages_waiting", "pending", { count: 3 }), "QuDesk: messages are waiting", /3 messages/],
    [alarm("messages_waiting", "sending", { count: 2 }), "QuDesk: messages stopped half way", /never finished/],
    [alarm("staff_waiting", "all"), "QuDesk: a new staff sign-in is not ready", /more than 10 minutes/],
    [alarm("deadline", "supabase_access_token:30", { name: "supabase_access_token", due: "2027-03-04" }), "QuDesk: renew the Supabase access token before 4 March 2027", /30 days/],
    [alarm("audit_broken", "x", { row: 41, reason: "hash" }, ["1234567890"]), "QuDesk: the activity log was changed", /row 41.*company 1234567890/is],
    [alarm("something_new", "x"), "QuDesk: something needs attention", /something_new/],
  ])("%o", (a, subject, text) => {
    const mail = alarmEmail([a]);
    expect(mail.subject).toBe(subject);
    expect(mail.text).toMatch(text);
    // The time in India and the number to hand to Claude.
    expect(mail.text).toContain("26 Dec 2026, 11:59 pm");
    expect(mail.text).toContain("alarm 12");
  });

  it("lists every kind of fault of the batch in one email", () => {
    const mail = alarmEmail([alarm("late", "backup"), alarm("messages_waiting", "pending", { count: 3 })]);
    expect(mail.subject).toBe("QuDesk: 2 things need attention");
    expect(mail.text).toMatch(/backup is missing[\s\S]*Messages are waiting/);
  });
});
