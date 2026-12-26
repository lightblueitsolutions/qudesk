import { expect, test } from "vitest";

// Fails on purpose: proves GitHub refuses a failing change. Never merge. The branch is closed straight after.
test("this check must fail", () => {
  expect("merged").toBe("refused");
});
