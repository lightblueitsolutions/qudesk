import { describe, expect, it } from "vitest";
import { checkMigration } from "./check-migrations";

const good = `
create table public.halls (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities(id),
  name text not null
);
alter table public.halls enable row level security;
create policy halls_read on public.halls for select to authenticated
  using (entity_id = (select private.current_entity_id()));
create index halls_entity_idx on public.halls (entity_id, name);
`;

describe("migration guard", () => {
  it("accepts a complete tenant table", () => {
    expect(checkMigration("a.sql", good)).toEqual([]);
  });

  it("rejects a table without entity_id, RLS, policy or index", () => {
    const p = checkMigration("b.sql", `create table public.things (\n  id uuid primary key\n);`);
    expect(p.map((x) => x.problem)).toEqual([
      "no entity_id column",
      "row level security not enabled in the same migration",
      "no policy in the same migration",
      "no index starting with entity_id in the same migration",
    ]);
  });

  it("rejects a bare auth.uid() and a per-row helper call", () => {
    const sql = good.replace("(select private.current_entity_id())", "private.current_entity_id()") +
      "create policy x on public.halls for select using (id = auth.uid());";
    const problems = checkMigration("c.sql", sql).map((x) => x.problem);
    expect(problems.some((p) => p.includes("bare auth.uid()"))).toBe(true);
    expect(problems.some((p) => p.includes("called per row"))).toBe(true);
  });

  it("rejects update grants on the event log", () => {
    const p = checkMigration("d.sql", "grant update on public.events to authenticated;");
    expect(p[0]?.problem).toMatch(/append-only/);
  });
});
