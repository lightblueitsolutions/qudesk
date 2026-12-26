/**
 * Every refusal has its own clear sentence (plan T6): each code a database function or a server
 * action can answer with is in ERROR_MESSAGES. Without one, people read "Something went wrong".
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ERROR_MESSAGES } from "../../lib/server/errors";
import { closeDb, db } from "./helpers";

afterAll(closeDb);
const ROOT = path.resolve(__dirname, "..", "..");

const files = (dir: string): string[] => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? files(p) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
});

/** Run by hand in the database console only; whoever does reads the code itself (docs/runbook.md). */
const BY_HAND = /^(emergency_|restart_super_admin$)/;

describe("a clear message for every error code", () => {
  it("the codes of the database functions", async () => {
    const r = await (await db()).query(`select p.proname, m[1] as code from pg_proc p join pg_namespace n on n.oid = p.pronamespace,
        regexp_matches(p.prosrc, 'private\\.fail\\(\\s*''([a-z_]+)''', 'g') m
      where n.nspname in ('public', 'private')`);
    const codes = r.rows.filter((x) => !BY_HAND.test(x.proname));
    expect(codes.length).toBeGreaterThan(300);
    expect([...new Set(codes.filter((x) => !ERROR_MESSAGES[x.code]).map((x) => x.code as string))].sort()).toEqual([]);
  });

  it("the codes chosen inside a condition, and those answered instead of raised", async () => {
    // private.fail(case when ... then 'x' else 'y' end), and jsonb_build_object('refused', 'x', ...).
    const r = await (await db()).query(`select p.proname, p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private')`);
    const missing = new Set<string>();
    for (const { proname, prosrc } of r.rows as { proname: string; prosrc: string }[]) {
      if (BY_HAND.test(proname)) continue;
      for (const m of prosrc.matchAll(/private\.fail\(\s*case([\s\S]*?)end\s*\)/g)) {
        for (const c of m[1]!.matchAll(/(?:then|else)\s+'([a-z_]+)'/g)) if (!ERROR_MESSAGES[c[1]!]) missing.add(c[1]!);
      }
      for (const m of prosrc.matchAll(/'refused',\s*'([a-z_]+)'/g)) if (!ERROR_MESSAGES[m[1]!]) missing.add(m[1]!);
    }
    expect([...missing].sort()).toEqual([]);
  });

  it("the codes of the server actions", () => {
    const missing = new Set<string>();
    let seen = 0;
    for (const f of [...files("lib"), ...files("app"), ...files("components")]) {
      const text = fs.readFileSync(path.join(ROOT, f), "utf8");
      for (const m of text.matchAll(/\b(?:fail|failWith|failed|messageFor)\(\s*"([a-z_]+)"/g)) {
        seen++;
        if (!ERROR_MESSAGES[m[1]!]) missing.add(`${m[1]} (${f})`);
      }
    }
    expect(seen).toBeGreaterThan(100);
    expect([...missing].sort()).toEqual([]);
  });
});
