import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..", "..");

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : walk(p);
    return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

describe("service key usage (instructions §9)", () => {
  it("only job routes import the service client or read SUPABASE_SECRET_KEY", () => {
    const offenders = ["app", "components", "lib"].flatMap((d) => walk(path.join(ROOT, d))).filter((f) => {
      const rel = path.relative(ROOT, f);
      if (rel.startsWith(path.join("app", "api", "jobs"))) return false;
      if (rel === path.join("lib", "supabase", "service.ts") || rel.endsWith("service-usage.test.ts")) return false;
      const src = fs.readFileSync(f, "utf8");
      return /supabase\/service["']/.test(src) || /SUPABASE_SECRET_KEY/.test(src);
    });
    expect(offenders.map((f) => path.relative(ROOT, f))).toEqual([]);
  });
});
