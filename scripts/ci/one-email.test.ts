import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qd-email-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

/** A stand-in for GitHub: how many runs failed lately, and what the run before this one did. */
const told = (failed: number, before: { conclusion: string; steps?: object[] } | "no answer", another = "success") => {
  fs.writeFileSync(path.join(dir, "jobs"), JSON.stringify({ jobs: before === "no answer" ? [] : [{ name: "Look", ...before }, { name: "Another", conclusion: another }] }));
  fs.writeFileSync(path.join(dir, "gh"), `#!/usr/bin/env bash
q="\${@: -1}"
case "$*" in
  *status=failure*) echo '{"total_count":${failed}}' | jq -r "$q";;
  *status=completed*) ${before === "no answer" ? "exit 1" : `echo '{"workflow_runs":[{"id":8,"conclusion":"cancelled"},{"id":7,"conclusion":"success"}]}' | jq -r "$q"`};;
  *runs/7/jobs*) jq -r "$q" "${dir}/jobs";;
  *) exit 1;;
esac`, { mode: 0o755 });
  const r = spawnSync("bash", [path.join(__dirname, "one-email.sh"), "watch-site.yml", "6", "Look"], {
    encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "a/b", GITHUB_OUTPUT: "/dev/null" } });
  return r.stdout.trim();
};
const quiet = (conclusion: string) => [{ name: "Look", conclusion: "success" }, { name: "Already told", conclusion }];

it("sends the first email", () => expect(told(0, { conclusion: "success", steps: quiet("skipped") })).toBe("told=no"));
it("stays quiet while the same fault goes on", () => {
  expect(told(1, { conclusion: "failure" })).toBe("told=yes");
  expect(told(1, { conclusion: "success", steps: quiet("success") })).toBe("told=yes");
});
it("tells of a second fault after a good run in between", () => expect(told(1, { conclusion: "success", steps: quiet("skipped") })).toBe("told=no"));
it("tells of its own fault when another job of the run had one", () => expect(told(1, { conclusion: "success", steps: quiet("skipped") }, "failure")).toBe("told=no"));
it("tells when GitHub gives no answer", () => expect(told(1, "no answer")).toBe("told=no"));
