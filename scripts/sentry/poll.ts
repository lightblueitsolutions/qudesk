/**
 * Sentry poll (D-0242). Run by .github/workflows/sentry-poll.yml three times a day.
 * The free Sentry plan has no automatic GitHub issue creation, so this does it:
 * - a new unresolved production issue in Sentry opens a GitHub issue labelled `sentry`, with the
 *   lines of code the error came through, so that the robot can find the cause (D-0265);
 * - a GitHub issue whose Sentry issue is resolved or ignored is closed;
 * - a GitHub issue closed by a person resolves its Sentry issue;
 * - an error after the GitHub close reopens the GitHub issue (regression).
 * Needs SENTRY_AUTH_TOKEN (scopes event:read, event:write, project:read) and GITHUB_TOKEN.
 */
import { planActions, issueBody, issueTitle, traceOf, type GithubIssue, type SentryEvent, type SentryIssue } from "./plan";

const SENTRY_API = "https://de.sentry.io/api/0";
const ORG = "light-blue-it-solutions";
const PROJECT = "qudesk";
const LABEL = "sentry";

const sentryToken = process.env.SENTRY_AUTH_TOKEN ?? "";
const githubToken = process.env.GITHUB_TOKEN ?? "";
const repo = process.env.GITHUB_REPOSITORY ?? "";
const dryRun = process.env.DRY_RUN === "1";

async function call<T>(url: string, token: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json", ...init.headers },
  });
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${url.split("?")[0]} -> ${res.status}`);
  return (res.status === 204 ? null : await res.json()) as T;
}

const sentry = <T>(path: string, init?: RequestInit) => call<T>(`${SENTRY_API}${path}`, sentryToken, init);
const github = <T>(path: string, init?: RequestInit) => call<T>(`https://api.github.com/repos/${repo}${path}`, githubToken, init);

async function unresolvedIssues(): Promise<SentryIssue[]> {
  const q = new URLSearchParams({ query: "is:unresolved environment:production", statsPeriod: "14d", limit: "100" });
  return sentry<SentryIssue[]>(`/projects/${ORG}/${PROJECT}/issues/?${q}`);
}

async function githubIssues(): Promise<GithubIssue[]> {
  const out: GithubIssue[] = [];
  for (let page = 1; page <= 10; page++) {
    type Raw = { number: number; title: string; state: "open" | "closed"; closed_at: string | null; pull_request?: unknown };
    const rows = await github<Raw[]>(`/issues?labels=${LABEL}&state=all&per_page=100&page=${page}`);
    for (const r of rows) if (!r.pull_request) out.push({ number: r.number, title: r.title, state: r.state, closedAt: r.closed_at });
    if (rows.length < 100) break;
  }
  return out;
}

async function sentryStatus(shortId: string): Promise<{ id: string; status: string } | null> {
  const rows = await sentry<{ id: string; status: string; shortId: string }[]>(
    `/projects/${ORG}/${PROJECT}/issues/?${new URLSearchParams({ query: shortId, statsPeriod: "90d" })}`,
  );
  return rows.find((r) => r.shortId === shortId) ?? null;
}

/** An issue without its trace is still worth raising. */
async function trace(s: SentryIssue): Promise<string[]> {
  try {
    return traceOf(await sentry<SentryEvent>(`/organizations/${ORG}/issues/${encodeURIComponent(s.id)}/events/latest/`));
  } catch (e) {
    console.log(`no trace for ${s.shortId}: ${e instanceof Error ? e.message : e}`);
    return [];
  }
}

async function main() {
  if (!sentryToken) {
    console.log("::warning::SENTRY_AUTH_TOKEN is not set; nothing to do. Add it as a repository secret (D-0242).");
    return;
  }
  if (!dryRun) {
    // Make sure the label exists; 422 means it already does.
    await github(`/labels`, { method: "POST", body: JSON.stringify({ name: LABEL, color: "8b5cf6", description: "Raised by the Sentry poll" }) }).catch(() => {});
  }
  const actions = planActions(await unresolvedIssues(), await githubIssues());
  console.log(`${actions.length} action(s)`);
  for (const a of actions) {
    if (dryRun) {
      console.log(`dry run: ${a.kind}`, "sentry" in a ? a.sentry.shortId : a.shortId);
      continue;
    }
    switch (a.kind) {
      case "create": {
        const r = await github<{ number: number }>(`/issues`, {
          method: "POST",
          body: JSON.stringify({ title: issueTitle(a.sentry), body: issueBody(a.sentry, await trace(a.sentry)), labels: [LABEL] }),
        });
        console.log(`opened #${r.number} for ${a.sentry.shortId}`);
        break;
      }
      case "reopen":
        await github(`/issues/${a.github.number}`, { method: "PATCH", body: JSON.stringify({ state: "open" }) });
        await github(`/issues/${a.github.number}/comments`, {
          method: "POST",
          body: JSON.stringify({ body: `${a.sentry.shortId} happened again after this was closed (last seen ${a.sentry.lastSeen} UTC). Reopened by the Sentry poll.` }),
        });
        console.log(`reopened #${a.github.number}`);
        break;
      case "resolve_in_sentry": {
        const s = await sentryStatus(a.shortId);
        if (s) await sentry(`/organizations/${ORG}/issues/${s.id}/`, { method: "PUT", body: JSON.stringify({ status: "resolved" }) });
        console.log(`resolved ${a.shortId} in Sentry (GitHub #${a.github.number} was closed)`);
        break;
      }
      case "check_and_close": {
        const s = await sentryStatus(a.shortId);
        if (s && s.status !== "unresolved") {
          await github(`/issues/${a.github.number}/comments`, {
            method: "POST",
            body: JSON.stringify({ body: `${a.shortId} is ${s.status} in Sentry. Closed by the Sentry poll.` }),
          });
          await github(`/issues/${a.github.number}`, { method: "PATCH", body: JSON.stringify({ state: "closed", state_reason: "completed" }) });
          console.log(`closed #${a.github.number}`);
        }
        break;
      }
    }
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
