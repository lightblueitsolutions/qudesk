import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { jobsOf, permissionsOf, workflowProblems } from "./check-workflows";

const DIR = path.resolve(__dirname, "..", "..", ".github", "workflows");
const files = fs.readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f));
const read = (f: string) => fs.readFileSync(path.join(DIR, f), "utf8");

describe("workflow guard", () => {
  it("catches each way a workflow could publish", () => {
    for (const bad of [
      'gh api -X PUT "repos/$R/pulls/$N/merge" -f sha="$SHA"',
      'gh api -X PUT "$R/pulls/$PR_NUMBER/merge"',
      'gh api "repos/$R/merges" -f base=main',
      "gh pr merge 12 --squash",
      "uses: someone/automerge-action@v1",
      "mutation { enablePullRequestAutoMerge }",
      "github.rest.pulls.merge({})",
      "mutation($id: ID!) { markPullRequestReadyForReview }",
      "git push origin HEAD:main",
      'git push origin "HEAD:$BASE"',
    ]) expect(workflowProblems("x.yml", `      run: ${bad}`), bad).not.toEqual([]);
  });

  it("leaves an ordinary push and a comment alone", () => {
    expect(workflowProblems("x.yml", '# a person merges it: gh pr merge\n  run: git push -u origin "$BRANCH"')).toEqual([]);
  });

  it("no workflow in this repository publishes by itself", () => {
    expect(files.length).toBeGreaterThan(0);
    expect(files.flatMap((f) => workflowProblems(f, read(f)))).toEqual([]);
  });
});

describe("the error-fixing robot", () => {
  const text = read("sentry-autofix.yml");
  const jobs = jobsOf(text);
  const writer = Object.entries(jobs).filter(([, j]) => j.includes("claude-code-action"));

  it("is the only robot workflow that writes a fix", () => {
    expect(files.filter((f) => read(f).includes("claude-code-action"))).toEqual(["sentry-autofix.yml"]);
    expect(files).not.toContain("sentry-autofix-approved.yml");
    expect(files).not.toContain("sentry-fix-approval.yml");
  });

  it("gives nothing by default, and only reading to the job where Claude and its tests run", () => {
    expect(text).toMatch(/^permissions: \{\}$/m);
    expect(writer).toHaveLength(1);
    expect(permissionsOf(writer[0]![1])).toEqual({ contents: "read" });
    expect(writer[0]![1]).toContain("persist-credentials: false");
  });

  it("runs none of the fix's own code in a job that can write", () => {
    for (const [name, job] of Object.entries(jobs)) {
      const p = permissionsOf(job);
      expect(Object.keys(p).length, `${name} names its permissions`).toBeGreaterThan(0);
      if (Object.values(p).includes("write")) expect(job, name).not.toMatch(/\b(npm|npx|node|tsx)\b/);
      expect(p.actions, name).toBeUndefined();
    }
  });

  it("always opens a draft", () => {
    expect(text.match(/-F draft=/g)).toHaveLength(1);
    expect(text).toContain("-F draft=true");
  });
});
