import { describe, expect, it } from "vitest";
import { alarmEmail, databaseSilentEmail } from "./alarm-email";
import type { Alarm } from "./minute";

const alarm = (kind: string, key: string, detail: Record<string, unknown> = {}, id = 12): Alarm => ({ id, kind, key, detail, first_at: "2026-12-26T18:29:00Z", times: 1 });

describe("the alarm email", () => {
  it.each<[Alarm, string, RegExp]>([
    [alarm("late", "sign_in_page"), "QuDesk: the sign-in page does not answer", /did not answer for 5 minutes/],
    [alarm("late", "backup"), "QuDesk: last night's backup is missing", /28 hours/],
    [alarm("late", "cron:qudesk-retention"), "QuDesk: the nightly cleaning is late", /has not run/],
    [alarm("job", "qudesk-audit-check"), "QuDesk: the nightly tamper check failed", /Nothing else stopped/],
    [alarm("job", "day_end"), "QuDesk: the nightly close failed", /tried again/],
    [alarm("job_item", "day_end:v1", { job: "day_end", item: "v1", organisation: "1234567890" }), "QuDesk: the nightly close skipped one record", /company 1234567890.*everyone else/is],
    [alarm("messages_waiting", "all", { count: 3 }), "QuDesk: messages are waiting", /3 messages/],
    [alarm("staff_waiting", "all", { count: 1 }), "QuDesk: a new staff sign-in is not ready", /more than 10 minutes/],
    [alarm("deadline", "supabase_access_token:30", { name: "supabase_access_token", due: "2027-03-04" }), "QuDesk: renew the Supabase access token before 4 March 2027", /30 days/],
    [alarm("audit_broken", "x", { organisation: "1234567890", row: 41, reason: "hash" }), "QuDesk: the activity log was changed", /row 41.*company 1234567890/is],
    [alarm("something_new", "x"), "QuDesk: something needs attention", /something_new/],
  ])("%o", (a, subject, text) => {
    const mail = alarmEmail([a]);
    expect(mail.subject).toBe(subject);
    expect(mail.text).toMatch(text);
    // The time in India and the number to hand to Claude.
    expect(mail.text).toContain("26 Dec 2026, 11:59 pm");
    expect(mail.text).toContain("alarm 12");
  });

  it("lists every alarm of the batch and cuts a very long list", () => {
    const many = Array.from({ length: 25 }, (_, i) => alarm("job_item", `day_end:${i}`, { job: "day_end", item: String(i), organisation: "1" }, i + 1));
    const mail = alarmEmail(many);
    expect(mail.subject).toBe("QuDesk: 25 things need attention");
    expect(mail.text).toContain("alarm 20");
    expect(mail.text).not.toContain("alarm 21");
    expect(mail.text).toContain("and 5 more");
  });

  it("stays the same text when it is sent again", () => {
    const a = alarm("messages_waiting", "all", { count: 3 });
    expect(alarmEmail([{ ...a, times: 9 }])).toEqual(alarmEmail([a]));
    expect(databaseSilentEmail()).toEqual(databaseSilentEmail());
  });
});
