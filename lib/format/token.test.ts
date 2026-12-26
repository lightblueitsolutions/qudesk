import { expect, it } from "vitest";
import { isToken, tokenText } from "./token";

it("writes at least so many digits and never cuts a number", () => {
  expect([tokenText(null, 7), tokenText("L", 7, 2), tokenText("L", 7, 1), tokenText(null, 1204)]).toEqual(["007", "L-07", "L-7", "1204"]);
});
it("finds a token by its number with or without the zeros and the letter", () => {
  const t = { token: "L-007", token_number: 7 };
  for (const x of ["7", "007", "l-007", "L7", " 07 "]) expect(isToken(x, t), x).toBe(true);
  for (const x of ["", "0", "70", "L-", "7a", "17", "D-7", "A007"]) expect(isToken(x, t), x).toBe(false);
});
