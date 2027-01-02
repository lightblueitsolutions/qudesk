import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const quiet = (script: string) => {
  const r = spawnSync("bash", [path.join(__dirname, "quiet.sh"), "bash", "-c", script], { encoding: "utf8" });
  return { code: r.status, said: r.stdout + r.stderr };
};

describe("the database job's public log", () => {
  it("names the file and the error's number, and never the row", () => {
    const r = quiet(`echo "Applying migration 20270101000100_example.sql..."; echo 'ERROR: duplicate key (SQLSTATE 23505)' >&2; echo 'Key (name)=(Arjun) already exists.' >&2; exit 3`);
    expect(r.code).toBe(3);
    expect(r.said).toBe("Applying migration 20270101000100_example.sql\nSQLSTATE 23505\n::error::bash stopped with code 3\n");
  });

  it("reads the short form of psql too", () => {
    expect(quiet(`echo 'psql:supabase/seed/catalogues.sql:3: ERROR:  42P01' >&2; exit 3`).said).toContain("ERROR:  42P01");
  });

  it("does not take a word of the message for a number", () => {
    expect(quiet(`echo 'ERROR: ADMIN owns this' >&2; exit 1`).said).toBe("::error::bash stopped with code 1\n");
  });

  it("names a failed connection or a lock, which have no number", () => {
    expect(quiet(`echo 'connection to server at "10.0.0.1" failed: Connection refused' >&2; exit 2`).said).toBe("Connection refused\n::error::bash stopped with code 2\n");
  });

  it("says which files were applied when all went well", () => {
    expect(quiet(`echo "Connecting..."; echo "Applying migration 20270101000100_example.sql..."`)).toEqual({ code: 0, said: "Applying migration 20270101000100_example.sql\nDone\n" });
  });
});
