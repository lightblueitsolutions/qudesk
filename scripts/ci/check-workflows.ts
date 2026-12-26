/**
 * Workflow guard (D-0253): no workflow may put a change on `main` by itself. A person merges,
 * after the owner's yes (CLAUDE.md, "The only approval rule"). Pure; run by the unit tests.
 */

const PUBLISHES: [RegExp, string][] = [
  [/pulls\/[^\s"']*\/merge\b/, "merges a pull request"],
  [/repos\/[^\s"']*\/merges\b|\$\{?\w+\}?\/merges\b/, "merges a branch"],
  [/\bgh\s[^\n]*\bpr\b[^\n]*\b(merge|ready)\b/, "merges a pull request or takes it out of draft"],
  [/enablePullRequestAutoMerge|mergePullRequest|mergeBranch|\bpulls\.merge\b|\brepos\.merge\b|\bauto[-_]?merge\b/i, "merges or sets a merge going"],
  [/markPullRequestReadyForReview|\/ready_for_review\b/, "takes a pull request out of draft"],
  [/\bdraft["']?\s*[=:]\s*["']?false/i, "takes a pull request out of draft"],
  [/\bgh\s[^\n]*\bworkflow\s+(run|enable)\b|(?<!workflows\/sentry-autofix\.yml)\/dispatches\b/, "starts another workflow"],
  [/\b(HEAD_)?BRANCH=/, "changes the branch it may push to"],
  [/git\/refs\b|\b(update|create)Ref\b|createCommitOnBranch/i, "moves a branch"],
  [/\/contents\/|createOrUpdateFileContents/i, "writes a file straight to a branch"],
  [/\bwrite-all\b/, "takes every right"],
  [/\bpull_request_target\b|\bworkflow_run\b/, "runs with rights on a stranger's change"],
];

/** Every action a workflow may use. A new one is a decision, because it runs with the job's rights. */
const ACTIONS = new Set([
  "actions/checkout", "actions/setup-node", "actions/setup-java", "actions/setup-python", "actions/upload-artifact",
  "actions/download-artifact", "actions/github-script", "gradle/actions/setup-gradle", "supabase/setup-cli", "anthropics/claude-code-action",
]);

/** Every right to write, by file. A new one is a decision too. */
const WRITES: Record<string, string[]> = {
  // Not a right in this repository: GitHub's pass for the run, which the live app checks (D-0402).
  "app-files.yml": ["id-token", "id-token", "id-token"],
  "sentry-autofix.yml": ["contents", "issues", "issues", "pull-requests"],
  "sentry-poll.yml": ["actions", "issues"],
  "tier-c.yml": ["pull-requests"],
  "voice-clips.yml": ["contents"],
};

/** Keys that reach the live database, its settings or its copies: for jobs that start from `main` only. */
const LIVE_KEYS = /secrets\.(SUPABASE_\w+|BLOB_\w+|BACKUP_\w+)/;

/** The only pushes allowed: the robot's own new branch, and a pull request's own branch. */
const ROBOT_PUSH = 'git push -u origin "$BRANCH"';
const HEAD_PUSH = 'git push origin "HEAD:refs/heads/$HEAD_BRANCH"';
const NOT_FROM_MAIN = "github.head_ref != github.event.repository.default_branch";

export function workflowProblems(file: string, text: string): string[] {
  const code = text.replace(/\\\n\s*/g, " ").split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  const out = PUBLISHES.filter(([re]) => re.test(code)).map(([, what]) => `${file}: ${what}`);
  for (const line of code.split("\n").filter((l) => /\bgit\b[^\n]*\bpush\b/.test(l)).map((l) => l.trim())) {
    if (line === ROBOT_PUSH && /^\s*BRANCH: autofix\//m.test(code)) continue;
    if (line === HEAD_PUSH && code.includes(NOT_FROM_MAIN)) continue;
    out.push(`${file}: pushes with "${line}"`);
  }
  for (const [, action] of code.matchAll(/\buses:\s*["']?([^\s"'@]+)/g)) if (!ACTIONS.has(action!)) out.push(`${file}: uses ${action}, which is not on the list`);
  // Pinned by content (P15): a tag can be moved to other code, a commit cannot. The tag stays beside it for people.
  // One way of writing only, so that another way (quotes, a one-line list, a space) cannot slip past.
  for (const line of code.split("\n")) {
    if (/["']?\buses["']?\s*:/.test(line) && !/^\s*(- )?uses: [\w./-]+@[0-9a-f]{40} # v\d+(\.\d+){2}$/.test(line)) out.push(`${file}: "${line.trim()}" is not pinned to a commit`);
    if (/["']?\b(image|container)["']?\s*:/.test(line) && !/^\s*container:\s*$/.test(line) && !/^\s*(image|container): [\w./:-]+@sha256:[0-9a-f]{64}$/.test(line)) out.push(`${file}: "${line.trim()}" is not pinned to a content`);
    if (/\bdocker\s+(run|pull|create)\b/.test(line) && !/@sha256:[0-9a-f]{64}\b/.test(line)) out.push(`${file}: "${line.trim()}" starts an image that is not pinned`);
    if (/\b(curl|wget)\b.*\|\s*(sudo\s+)?(ba|z|da)?sh\b/.test(line)) out.push(`${file}: "${line.trim()}" runs a file straight from the internet`);
  }
  if (/secrets\s*\[|toJSON\(\s*secrets/i.test(code)) out.push(`${file}: reads keys without naming them`);
  if (LIVE_KEYS.test(code.split(/^jobs:/m)[0]!)) out.push(`${file}: gives a key of the live project to every job`);
  for (const [job, body] of Object.entries(jobsOf(code)))
    if (LIVE_KEYS.test(body) && !/^ {4}if: github\.ref == 'refs\/heads\/main'$/m.test(body)) out.push(`${file}: the job ${job} holds a key of the live project and may start from any branch`);
  const writes = [...code.matchAll(/([\w-]+)["']?:\s+["']?write\b/g)].map((m) => m[1]!).sort();
  if (writes.join() !== (WRITES[file] ?? []).join()) out.push(`${file}: may write to ${writes.join(", ") || "nothing"}, not as listed`);
  return out;
}

/** The text of each job, by its key. Jobs are the two-space keys under `jobs:`. */
export function jobsOf(text: string): Record<string, string> {
  const body = text.split(/^jobs:\s*$/m)[1] ?? "";
  const out: Record<string, string> = {};
  let key = "";
  for (const line of body.split("\n")) {
    const m = /^ {2}["']?([\w-]+)["']?\s*:\s*(#.*)?$/.exec(line);
    if (m) out[(key = m[1]!)] = "";
    else if (key) out[key] += `${line}\n`;
  }
  return out;
}

/** The permission lines of one job: { contents: "read" }. Empty when the job names none. */
export function permissionsOf(job: string): Record<string, string> {
  const block = /^ {4}permissions:\s*\n((?: {6}[\w-]+:.*\n)+)/m.exec(job)?.[1] ?? "";
  return Object.fromEntries([...block.matchAll(/^ {6}([\w-]+):\s*(\w+)/gm)].map((m) => [m[1]!, m[2]!]));
}
