import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qd-settings-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const compare = (want: object, have: object) => {
  for (const [n, v] of Object.entries({ want, have })) fs.writeFileSync(path.join(dir, n), JSON.stringify(v));
  const r = spawnSync("bash", [path.join(__dirname, "compare-settings.sh"), path.join(dir, "want"), path.join(dir, "have")], { encoding: "utf8" });
  return [r.status, r.stdout.trim()];
};

it("passes when every written setting is the same, whatever else there is", () => {
  expect(compare({ a: 6, b: true, c: "x\n" }, { a: 6, b: true, c: "x", other: "secret" })).toEqual([0, "Every setting is as written."]);
});

it("names each different or missing setting, and no value", () => {
  const [status, out] = compare({ a: 6, b: true, c: "x" }, { a: 8, b: true, private: "p" });
  expect(status).toBe(1);
  expect(out).toContain("a, c");
  expect(out).not.toMatch(/8|private/);
});
