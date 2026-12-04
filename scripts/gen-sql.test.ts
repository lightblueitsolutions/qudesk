import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { generateSql, OUTPUT } from "./gen-sql";

describe("generated catalogue SQL", () => {
  it("is up to date with the TypeScript catalogues (run npm run gen:sql)", () => {
    expect(fs.readFileSync(OUTPUT, "utf8")).toBe(generateSql());
  });
});
