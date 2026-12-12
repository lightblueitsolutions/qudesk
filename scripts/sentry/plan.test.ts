import { describe, expect, it } from "vitest";
import { issueBody, issueTitle, planActions, shortIdOf, type GithubIssue, type SentryIssue } from "./plan";

const s = (shortId: string, lastSeen = "2026-12-12T10:00:00Z"): SentryIssue => ({
  shortId,
  title: "TypeError: x is undefined",
  culprit: "/desk",
  level: "error",
  count: "3",
  userCount: 0,
  firstSeen: "2026-12-12T09:00:00Z",
  lastSeen,
  permalink: `https://light-blue-it-solutions.sentry.io/issues/${shortId}/`,
  status: "unresolved",
});
const g = (number: number, id: string, state: "open" | "closed", closedAt: string | null = null): GithubIssue => ({
  number,
  title: `[${id}] TypeError: x is undefined`,
  state,
  closedAt,
});

describe("sentry poll plan (D-0242)", () => {
  it("reads the short ID from the title prefix", () => {
    expect(shortIdOf("[QUDESK-12] Error: boom")).toBe("QUDESK-12");
    expect(shortIdOf("Error: boom")).toBeNull();
  });

  it("opens an issue for a new Sentry issue and leaves an open one alone", () => {
    const a = planActions([s("QUDESK-1"), s("QUDESK-2")], [g(5, "QUDESK-2", "open")]);
    expect(a).toEqual([{ kind: "create", sentry: s("QUDESK-1") }]);
  });

  it("resolves in Sentry when a person closed the GitHub issue", () => {
    const a = planActions([s("QUDESK-3", "2026-12-12T10:00:00Z")], [g(6, "QUDESK-3", "closed", "2026-12-12T11:00:00Z")]);
    expect(a[0]).toMatchObject({ kind: "resolve_in_sentry", shortId: "QUDESK-3" });
  });

  it("reopens when the error came back after the close", () => {
    const a = planActions([s("QUDESK-4", "2026-12-12T12:00:00Z")], [g(7, "QUDESK-4", "closed", "2026-12-12T11:00:00Z")]);
    expect(a[0]).toMatchObject({ kind: "reopen", github: { number: 7 } });
  });

  it("checks open GitHub issues whose Sentry issue is no longer unresolved", () => {
    expect(planActions([], [g(8, "QUDESK-5", "open"), g(9, "QUDESK-6", "closed", "2026-12-01T00:00:00Z")])).toEqual([
      { kind: "check_and_close", github: g(8, "QUDESK-5", "open"), shortId: "QUDESK-5" },
    ]);
  });

  it("uses the newest GitHub issue when there are two", () => {
    const a = planActions([s("QUDESK-7")], [g(10, "QUDESK-7", "closed", "2026-12-12T11:00:00Z"), g(11, "QUDESK-7", "open")]);
    expect(a).toEqual([]);
  });

  it("keeps titles short and the body free of event data", () => {
    const long = { ...s("QUDESK-8"), title: "x".repeat(300) };
    expect(issueTitle(long).length).toBe(200);
    const body = issueBody(s("QUDESK-8"));
    expect(body).toContain("QUDESK-8");
    expect(body).not.toMatch(/breadcrumb|request|user/i);
  });
});
