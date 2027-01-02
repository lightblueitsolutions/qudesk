import { expect, it } from "vitest";
import { run, safeMessage, whatIsSafe } from "./run";

const DATABASE_SAID = [
  "Applying migration 20270101000100_first.sql...",
  "Applying migration 20270101000200_second.sql...",
  "ERROR: duplicate key value violates unique constraint \"contacts_name\" (SQLSTATE 23505)",
  "Key (name)=(Meera (Desk 2) Nair) already exists.",
  "Failing row contains (7, \"said \"\"hello\"\"\", Please call",
  "first., Meera Nair, 61).",
  "invalid input syntax for type json: 'O'Meera'",
].join("\n");

it("names the file and the number of the error, and nothing the database quoted", () => {
  expect(whatIsSafe(DATABASE_SAID)).toBe(": in 20270101000200_second.sql, SQLSTATE 23505");
  expect(whatIsSafe("gpg: decryption failed: Bad session key\nMeera")).toBe(": Bad session key, decryption failed");
  expect(whatIsSafe("Meera Nair 98111")).toBe("");
});

it("gives the same from a program that stops", async () => {
  await expect(run("bash", ["-c", "cat >&2; exit 3"], { input: DATABASE_SAID })).rejects.toThrow(
    /^bash -c stopped with code 3: in 20270101000200_second\.sql, SQLSTATE 23505$/);
  // Some versions of the Supabase tool write the error as data, on the other channel.
  await expect(run("bash", ["-c", "cat; exit 1"], { input: `{"message":"${"ERROR: x (SQLSTATE 23505)\\nKey (n)=(Meera) is duplicated."}"}` })).rejects.toThrow(
    /^bash -c stopped with code 1: SQLSTATE 23505$/);
});

it("names a database error by its number", () => {
  expect(safeMessage(Object.assign(new Error('invalid input syntax: "Meera"'), { code: "22P02" }))).toBe("The database refused a step: SQLSTATE 22P02");
  expect(safeMessage(new Error("The store holds no copy"))).toBe("The store holds no copy");
});
