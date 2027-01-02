import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isValidUsername, normaliseUsername, USERNAME_PATTERN, USERNAME_RE } from "./username";

describe("username rule (v4.1 §5.1)", () => {
  it.each(["abc", "demo", "demo-rahul", "a.b", "ab_c", "x12", "a".repeat(30), "head.office-2"])("accepts %s", (u) => {
    expect(isValidUsername(u)).toBe(true);
  });

  it.each(["ab", "a".repeat(31), "-abc", "abc-", "_abc", "abc_", ".abc", "abc.", "a,b", "a b", "Abc", "ab@c", ""])("refuses %j", (u) => {
    expect(isValidUsername(u)).toBe(false);
  });

  it("lower-cases and trims before every check", () => {
    expect(normaliseUsername("  AbcD ")).toBe("abcd");
  });

  it("needs a letter, so a mobile number is never a username (D-0283)", () => {
    for (const u of ["9812377001", "12-34", "1.2_3"]) expect(isValidUsername(u)).toBe(false);
  });

  it("the HTML pattern agrees with the regex", () => {
    const re = new RegExp(`^(?:${USERNAME_PATTERN})$`, "v");
    for (const u of ["abc", "a.b", "-ab", "ab-", "a,b", "head.office-2", "12345"]) expect(re.test(u)).toBe(USERNAME_RE.test(u));
  });

  it("the database function holds the same regex", () => {
    const dir = path.resolve(__dirname, "..", "..", "supabase", "migrations");
    const sql = fs.readdirSync(dir).sort().map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n");
    const defs = [...sql.matchAll(/function private\.username_ok[\s\S]*?p ~ '([^']+)'/g)];
    expect(defs.at(-1)?.[1]).toBe(USERNAME_RE.source);
  });
});
