/**
 * Workflow guard (D-0253): no workflow may put a change on `main` by itself. A person merges,
 * after the owner's yes (CLAUDE.md, "The only approval rule"). Pure; run by the unit tests.
 */

const PUBLISHES: [RegExp, string][] = [
  [/pulls\/[^\s"']*\/merge\b/, "merges a pull request"],
  [/repos\/[^\s"']*\/merges\b/, "merges a branch"],
  [/\bgh\s+pr\s+merge\b/, "merges a pull request"],
  [/enablePullRequestAutoMerge|mergePullRequest|\bpulls\.merge\b|\bauto[-_]?merge\b/i, "merges or sets a merge going"],
  [/markPullRequestReadyForReview|\/ready_for_review\b/, "takes a pull request out of draft"],
  [/\bgit\s+push\b[^\n]*(\bmain\b|\$\{?BASE\b|default_branch)/, "pushes to main"],
  [/git\/refs\/heads\/(main\b|\$\{?BASE\b)/, "moves main"],
];

export function workflowProblems(file: string, text: string): string[] {
  const code = text.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  return PUBLISHES.filter(([re]) => re.test(code)).map(([, what]) => `${file}: ${what}`);
}

/** The text of each job, by its key. Jobs are the two-space keys under `jobs:`. */
export function jobsOf(text: string): Record<string, string> {
  const body = text.split(/^jobs:\s*$/m)[1] ?? "";
  const out: Record<string, string> = {};
  let key = "";
  for (const line of body.split("\n")) {
    const m = /^ {2}([\w-]+):\s*$/.exec(line);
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
