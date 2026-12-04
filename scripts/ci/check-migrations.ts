/**
 * Migration guard (spec 07 §6 guard 1; instructions §5).
 *
 * For every `create table` in supabase/migrations/*.sql (public schema), the SAME file must:
 *   - give the table an `entity_id` column (unless the table is on the platform allow-list),
 *   - enable row level security on it,
 *   - create at least one policy on it,
 *   - create an index whose first column is entity_id (for tenant tables).
 * It also fails on a bare auth.uid()/auth.jwt() call that is not wrapped in (select ...),
 * and on UPDATE/DELETE grants or policies on events and audit_logs.
 * Tables in the `private` schema are server-only security support (no client grants, not
 * exposed by the Data API): they are exempt from the entity_id, index and policy rules but
 * still need RLS on.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const MIGRATIONS = path.join(ROOT, "supabase", "migrations");

/** Platform tables that are not owned by one tenant. Adding one is a deliberate edit (and a decision-log row). */
export const PLATFORM_ALLOW_LIST = new Set([
  "entities",
  "plans",
  "platform_admins",
  "platform_support_sessions",
  "display_pairings",
  "permission_catalogue",
  "role_templates",
  "setting_definitions",
]);

export interface Problem { file: string; table: string; problem: string }

const strip = (sql: string) => sql.replace(/--.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

export function checkMigration(file: string, rawSql: string): Problem[] {
  const sql = strip(rawSql);
  const problems: Problem[] = [];
  const tableRe = /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:(public|private)\.)?"?([a-z_][a-z0-9_]*)"?\s*\(([\s\S]*?)\n\s*\)\s*(?:partition[^;]*)?;/gi;
  for (const m of sql.matchAll(tableRe)) {
    const schema = (m[1] ?? "public").toLowerCase();
    const table = m[2]!.toLowerCase();
    const body = m[3]!;
    const qualified = `(?:${schema}\\.)?"?${table}"?`;
    const isPlatform = PLATFORM_ALLOW_LIST.has(table) || schema === "private";
    if (!isPlatform && !/\bentity_id\b/i.test(body)) problems.push({ file, table, problem: "no entity_id column" });
    if (!new RegExp(`alter\\s+table\\s+(?:only\\s+)?${qualified}\\s+enable\\s+row\\s+level\\s+security`, "i").test(sql))
      problems.push({ file, table, problem: "row level security not enabled in the same migration" });
    if (schema === "public" && !new RegExp(`create\\s+policy\\s+[\\s\\S]*?\\bon\\s+${qualified}\\b`, "i").test(sql))
      problems.push({ file, table, problem: "no policy in the same migration" });
    if (!isPlatform && !new RegExp(`create\\s+(?:unique\\s+)?index\\s+[\\s\\S]*?\\bon\\s+${qualified}\\s*(?:using\\s+\\w+\\s*)?\\(\\s*entity_id\\b`, "i").test(sql))
      problems.push({ file, table, problem: "no index starting with entity_id in the same migration" });
  }

  // Bare auth.uid() / auth.jwt() inside a policy: must be (select auth.uid()).
  for (const p of sql.matchAll(/create\s+policy[\s\S]*?;/gi)) {
    const text = p[0];
    const bare = text.replace(/\(\s*select\s+auth\.(uid|jwt)\(\)\s*\)/gi, "").match(/auth\.(uid|jwt)\(\)/i);
    if (bare) problems.push({ file, table: "(policy)", problem: `bare auth.${bare[1]}() in a policy; wrap it as (select auth.${bare[1]}())` });
    const helper = text.replace(/\(\s*select\s+(private|public)\.[a-z_]+\([^)]*\)\s*\)/gi, "").match(/\b(private|public)\.([a-z_]+)\(/i);
    if (helper) problems.push({ file, table: "(policy)", problem: `helper ${helper[0]}) called per row; wrap it in (select ...)` });
  }

  for (const t of ["events", "audit_logs"]) {
    if (new RegExp(`grant\\s+[^;]*\\b(update|delete|truncate)\\b[^;]*\\bon\\s+(?:table\\s+)?(?:public\\.)?${t}\\b`, "i").test(sql))
      problems.push({ file, table: t, problem: "UPDATE/DELETE/TRUNCATE granted on an append-only table" });
    if (new RegExp(`create\\s+policy[^;]*\\bon\\s+(?:public\\.)?${t}\\b[^;]*\\bfor\\s+(update|delete|all)\\b`, "i").test(sql))
      problems.push({ file, table: t, problem: "UPDATE/DELETE policy on an append-only table" });
  }
  return problems;
}

if (require.main === module) {
  if (!fs.existsSync(MIGRATIONS)) {
    console.log("Migration guard passed (no migrations yet).");
    process.exit(0);
  }
  const files = fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
  const names = new Set<string>();
  const problems: Problem[] = [];
  for (const f of files) {
    if (!/^\d{14}_[a-z0-9_]+\.sql$/.test(f)) problems.push({ file: f, table: "-", problem: "file name must be <14-digit timestamp>_<snake_case>.sql" });
    const stamp = f.slice(0, 14);
    if (names.has(stamp)) problems.push({ file: f, table: "-", problem: "duplicate timestamp" });
    names.add(stamp);
    problems.push(...checkMigration(f, fs.readFileSync(path.join(MIGRATIONS, f), "utf8")));
  }
  if (problems.length) {
    console.error("Migration guard failed:");
    for (const p of problems) console.error(`  ${p.file}  ${p.table}: ${p.problem}`);
    process.exit(1);
  }
  console.log(`Migration guard passed (${files.length} migrations).`);
}
