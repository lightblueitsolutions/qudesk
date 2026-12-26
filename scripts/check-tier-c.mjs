// Gate G15. A pull request that touches a Tier C area must list card ids in its description,
// and each id must already be marked Approved in docs/approvals/ ON THE TARGET BRANCH before
// it can merge to main or release.
//
// Anti-self-approval rules:
//  1. Approvals are read from the target branch (git show), never from the pull request's files.
//  2. A pull request that edits docs/approvals/ may change nothing else.
//  3. Changes to the checks and CI themselves are Tier C (see tierCPaths).
//  4. An approval counts for one pull request at one version only (P10, D-0266): its line names
//     the pull request's number and the full id of its newest commit. One more commit, or
//     another pull request, needs a new yes. After the merge the line can approve nothing.
//  5. The Tier C workflow runs this script as it exists on the target branch, so a pull
//     request cannot edit the check and be judged by its own edit.
//
// Usage: BASE_REF=origin/main BASE_BRANCH=main PR_BODY="..." node scripts/check-tier-c.mjs
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export const tierCPaths = [
  // The same areas as HomeDesk (owner, 13 Dec 2026: "make all three of their safeties same"),
  // mapped to QuDesk's folders.
  // Database: schema, policies, tests, seed data, functions, config
  /^supabase\//,
  // The checks and CI themselves
  /^\.github\//,
  /^scripts\//,
  /^(playwright|vitest)(\.\w+)?\.config\./,
  /^eslint\.config\./,
  // What the checks and the release install and run, beside their keys
  /^package(-lock)?\.json$/,
  // Approvals themselves
  /^docs\/approvals\//,
  // Logins, permissions, tenancy, platform admin (plans and billing live here)
  /^lib\/(auth|permissions|platform|privacy|sessions|admin|supabase)\//,
  /^app\/\((auth)\)\//,
  /^app\/(platform|connect-ai)\//,
  /^app\/api\/(auth|privacy)\//,
  /^proxy\.ts$/,
  // Destructive and compliance areas
  /storage.*polic/i,
  /retention/i,
  /(^|\/)exports?\//,
];

export function isTierC(files) {
  return files.filter((f) => tierCPaths.some((re) => re.test(f)));
}

/** Files under docs/approvals/ that carry approvals (the README does not). */
export function approvalFiles(files) {
  return files.filter((f) => /^docs\/approvals\/(?!README\.md$).+\.md$/.test(f));
}

export function cardIds(body) {
  return [...new Set([...(body ?? "").matchAll(/TC-P\d+M\d+-\d+/g)].map((m) => m[0]))];
}

// An approval line starts with the exact card id followed by "Approved" as the next field, and
// names the pull request and version, for example (the version is 40 characters long):
// "TC-P1M2-01 · Approved · 26 Dec 2026 · <link> · pull request 153 at cc097546447c...".
// "TC-P1M2-010 · Approved" does not approve TC-P1M2-01, and "TC-P1M2-01 · Not approved" or
// "TC-P1M2-01 · Pending (Approved later?)" approve nothing.
export function unapproved(ids, approvalText, pull) {
  if (!Number.isInteger(pull?.number) || !/^[0-9a-f]{40}$/.test(pull?.sha ?? "")) return ids;
  const lines = (approvalText ?? "").split("\n");
  const version = new RegExp(`\\bpull request #?${pull.number} at \`?${pull.sha}(?![0-9a-f])`, "i");
  return ids.filter(
    (id) =>
      !lines.some(
        (line) =>
          new RegExp(`^[\\s>*\`|-]*${id}(?![\\d])[\\s*\`|]*[·:|—–-][\\s*\`|]*Approved\\b`, "i").test(line) && version.test(line),
      ),
  );
}

/** The pull request this run is about, from GitHub's own event file. */
export function pullOf(event) {
  return { number: event?.pull_request?.number, sha: event?.pull_request?.head?.sha };
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });

function approvalsOnBase(base) {
  let names = [];
  try {
    names = git("ls-tree", "-r", "--name-only", base, "docs/approvals").split("\n").filter(Boolean);
  } catch {
    return "";
  }
  return approvalFiles(names)
    .map((f) => git("show", `${base}:${f}`))
    .join("\n");
}

if (
  process.argv[1]?.endsWith("check-tier-c.mjs") ||
  process.argv[1]?.endsWith("check-tier-c.base.mjs")
) {
  const base = process.env.BASE_REF ?? "origin/main";
  const files = git("diff", "--name-only", `${base}...HEAD`).split("\n").filter(Boolean);
  const touched = isTierC(files);
  if (!touched.length) {
    console.log("No Tier C area touched.");
    process.exit(0);
  }
  console.log(`Tier C area touched (label tier-c):\n  ${touched.join("\n  ")}`);

  const approvalEdits = files.filter((f) => f.startsWith("docs/approvals/"));
  if (approvalEdits.length && files.length > approvalEdits.length) {
    console.error(
      "A pull request that edits docs/approvals/ may change nothing else. Record approvals in their own pull request.",
    );
    process.exit(1);
  }

  const into = process.env.BASE_BRANCH ?? "main";
  if (!["main", "release"].includes(into)) process.exit(0);

  // Approval-only pull requests are the one way approvals get recorded; a person merges them.
  if (approvalEdits.length) {
    console.log("Approval-only pull request: a person must review and merge it.");
    process.exit(0);
  }

  const ids = cardIds(process.env.PR_BODY);
  if (!ids.length) {
    console.error("Tier C pull request has no card ids (TC-P#M#-##) in its description.");
    process.exit(1);
  }
  const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")) : {};
  const pull = pullOf(event);
  const missing = unapproved(ids, approvalsOnBase(base), pull);
  if (missing.length) {
    console.error(`Not approved in docs/approvals/ on ${into} for pull request ${pull.number} at ${pull.sha}: ${missing.join(", ")}`);
    process.exit(1);
  }
  console.log("All Tier C cards approved.");
}
