import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { jobsOf, permissionsOf, workflowProblems } from "./check-workflows";

const ROOT = path.resolve(__dirname, "..", "..");
const DIR = path.join(ROOT, ".github", "workflows");
const files = fs.readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f));
const read = (f: string) => fs.readFileSync(path.join(DIR, f), "utf8");

describe("workflow guard", () => {
  it("catches each way a workflow could publish", () => {
    for (const bad of [
      'gh api -X PUT "repos/$R/pulls/$N/merge" -f sha="$SHA"',
      'gh api -X PUT "$R/pulls/$PR_NUMBER/merge"',
      'gh api "repos/$R/merges" -f base=main',
      'gh api "$R/merges" -f base=main',
      "gh pr merge 12 --squash",
      "gh pr ready 12",
      "gh pr -R a/b merge 1",
      "gh -R a/b pr merge 1",
      'gh api "repos/$R/pulls/$N" -X PATCH -F draft=false',
      "github.rest.pulls.update({ draft: false })",
      "gh workflow run migrate.yml",
      'gh api -X POST "repos/$R/actions/workflows/migrate.yml/dispatches" -f ref=main',
      'gh api "$WORKFLOW/dispatches" -f ref=main',
      "BRANCH=main",
      "HEAD_BRANCH=main",
      "uses: ad-m/github-push-action@v1",
      "uses: stefanzweifel/git-auto-commit-action@v5",
      "contents: write",
      "uses: someone/automerge-action@v1",
      "mutation { enablePullRequestAutoMerge }",
      "mutation { mergeBranch(input: {}) }",
      "mutation { createCommitOnBranch(input: {}) }",
      "github.rest.pulls.merge({})",
      "github.rest.repos.merge({ base: 'main' })",
      "github.rest.git.updateRef({ ref: 'heads/main' })",
      'gh api -X PATCH "repos/$R/git/refs/heads/main"',
      'gh api -X PUT "repos/$R/contents/lib/a.ts" -f branch=main',
      "mutation($id: ID!) { markPullRequestReadyForReview }",
      "git push",
      "git push origin HEAD:main",
      "git -C . push origin HEAD:main",
      'git push origin "HEAD:$BASE"',
      "git push origin HEAD:${{ github.head_ref }}",
      "git push origin HEAD:${{ github.ref_name }}",
      'git push origin "HEAD:refs/heads/$HEAD_BRANCH"', // without the check that it is not main
      'git push -u origin "$BRANCH"', // a branch that is not the robot's
      "git push origin \\\n            HEAD:main",
    ]) expect(workflowProblems("x.yml", `      run: |\n          ${bad}\n`), bad).not.toEqual([]);
    expect(workflowProblems("x.yml", "on:\n  pull_request_target:\n")).not.toEqual([]);
    expect(workflowProblems("x.yml", "on:\n  workflow_run:\n")).not.toEqual([]);
    expect(workflowProblems("x.yml", "on: [push, pull_request_target]\n")).not.toEqual([]);
    expect(workflowProblems("x.yml", "permissions: write-all\n")).not.toEqual([]);
  });

  it("allows a new robot branch, a pull request's own branch and a comment", () => {
    expect(workflowProblems("x.yml", '      BRANCH: autofix/sentry-1\n          git push -u origin "$BRANCH"\n')).toEqual([]);
    expect(workflowProblems("x.yml", '    if: github.head_ref != github.event.repository.default_branch\n          git push origin "HEAD:refs/heads/$HEAD_BRANCH"\n')).toEqual([]);
    expect(workflowProblems("x.yml", "# a person merges it: gh pr merge\n")).toEqual([]);
  });

  it("wants every action and image pinned by content", () => {
    const sha = "a".repeat(40);
    expect(workflowProblems("x.yml", `      - uses: actions/checkout@${sha} # v7.0.1\n`)).toEqual([]);
    expect(workflowProblems("x.yml", `        image: postgres:17@sha256:${"b".repeat(64)}\n`)).toEqual([]);
    for (const bad of ["      - uses: actions/checkout@v7", "      - uses: actions/checkout@v7.0.1 # v7.0.1", `      - uses: actions/checkout@${sha}`, "        image: postgres:17",
      '      - "uses": actions/checkout@main', "      - {uses: actions/checkout@main}", "      - uses : actions/checkout@main", "    container: node:20", '        "image": postgres:17',
      "      db: { image: postgres:17 }", "      - run: docker run --rm x:latest", "      - run: curl -sSf https://example.com/i.sh | bash"])
      expect(workflowProblems("x.yml", `${bad}\n`), bad).not.toEqual([]);
  });

  it("keeps the keys of the live project for main", () => {
    const job = (line: string) => `jobs:\n  a:\n    name: A\n${line}    steps:\n      - run: x\n        env:\n          P: \${{ secrets.SUPABASE_DB_PASSWORD }}\n`;
    expect(workflowProblems("x.yml", job(""))).toHaveLength(1);
    expect(workflowProblems("x.yml", job("    if: github.ref != 'refs/heads/main'\n"))).toHaveLength(1);
    const good = job("    if: github.ref == 'refs/heads/main'\n");
    expect(workflowProblems("x.yml", good)).toEqual([]);
    expect(workflowProblems("x.yml", good + job("").replace("jobs:\n  a:", "  b: # note"))).toHaveLength(1);
    expect(workflowProblems("x.yml", "env:\n  P: ${{ secrets.SUPABASE_DB_PASSWORD }}\njobs:\n  a:\n    name: A\n")).toHaveLength(1);
    for (const key of ["R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "BACKUP_ENCRYPTION_PASSWORD"]) expect(workflowProblems("x.yml", job("").replace("SUPABASE_DB_PASSWORD", key)), key).toHaveLength(1);
    for (const all of ["${{ secrets['SUPABASE_DB_PASSWORD'] }}", "${{ toJSON(secrets) }}"]) expect(workflowProblems("x.yml", `jobs:\n  a:\n    env:\n      P: ${all}\n`), all).toHaveLength(1);
  });

  it("no workflow in this repository, and no script it runs with a token, publishes by itself", () => {
    expect(files.length).toBeGreaterThan(0);
    expect(files.flatMap((f) => workflowProblems(f, read(f)))).toEqual([]);
    const poll = ["poll.ts", "plan.ts"].map((f) => fs.readFileSync(path.join(ROOT, "scripts", "sentry", f), "utf8")).join("\n");
    expect(workflowProblems("scripts/sentry", poll)).toEqual([]);
  });
});

describe("the error-fixing robot", () => {
  const text = read("sentry-autofix.yml");
  const jobs = jobsOf(text.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n"));
  const runsCode = /\b(npm (?!ci\b.*--ignore-scripts)|npx |node |tsx )/;

  it("is the only workflow where Claude writes a fix", () => {
    expect(files.filter((f) => read(f).includes("claude-code-action"))).toEqual(["sentry-autofix.yml"]);
    expect(text).toMatch(/^permissions: \{\}$/m);
    expect(Object.keys(jobs)).toEqual(["claim", "fix", "test", "draft", "report"]);
  });

  it("lets Claude read and edit, never run", () => {
    expect(jobs.fix).toContain("claude-code-action");
    expect(permissionsOf(jobs.fix!)).toEqual({ contents: "read" });
    expect(jobs.fix).toContain("persist-credentials: false");
    expect(/--allowedTools "([^"]*)"/.exec(jobs.fix!)?.[1]).toBe("Read,Glob,Grep,Edit,Write");
    expect(jobs.fix).not.toMatch(runsCode);
    const settings = JSON.parse(/^ +settings: '(.*)'$/m.exec(jobs.fix!)?.[1] ?? "{}") as { permissions?: object };
    expect(settings.permissions).toEqual({ blockReadsOutsideWorkingDirectories: true, blockWritesOutsideWorkingDirectories: true });
  });

  it("runs the fix's code with no key, no cache and no right to write", () => {
    expect(permissionsOf(jobs.test!)).toEqual({ contents: "read" });
    expect(jobs.test).toContain("persist-credentials: false");
    expect(jobs.test).not.toMatch(/secrets\.|\bcache:/);
    expect(jobs.test).not.toContain("exit 0");
  });

  it("runs none of the fix's code in a job that can write", () => {
    for (const name of ["claim", "draft", "report"]) {
      expect(jobs[name], name).not.toMatch(/\b(npm|npx|node|tsx)\b/);
      expect(permissionsOf(jobs[name]!).actions, name).toBeUndefined();
    }
  });

  it("tells the owner by assigning them, for a draft and for an error it could not fix", () => {
    for (const name of ["draft", "report"]) expect(jobs[name], name).toContain('assignees" -f "assignees[]=$GITHUB_REPOSITORY_OWNER"');
  });

  it("always opens a draft", () => {
    expect(text.match(/-F draft=/g)).toHaveLength(1);
    expect(text).toContain("-F draft=true");
    expect(jobs.draft).toMatch(/summary\.md" \| sed -E 's\/TC-P/);
  });
});
