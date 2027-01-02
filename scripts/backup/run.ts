import { spawn } from "node:child_process";

/** Words that say what went wrong and can hold nothing of ours. */
const KNOWN = ["Bad session key", "decryption failed", "no valid OpenPGP data", "Connection refused", "password authentication failed",
  "timeout expired", "server closed the connection", "No space left on device", "Cannot connect to the Docker daemon", "statement timeout", "lock timeout"];

/**
 * The logs of this repository are public, and a database error can quote a whole row. So a
 * program's own words are never passed on: only the error's number, the file it came from and
 * the fixed words above.
 */
export function whatIsSafe(err: string): string {
  const file = [...err.matchAll(/Applying migration (\d{14}_[a-z0-9_]+\.sql)/g)].at(-1)?.[1];
  const state = [...err.matchAll(/SQLSTATE:? ([0-9A-Z]{5})\b/g)].at(-1)?.[1];
  const parts = [file && `in ${file}`, state && `SQLSTATE ${state}`, ...KNOWN.filter((k) => err.includes(k))].filter(Boolean);
  return parts.length ? `: ${parts.join(", ")}` : "";
}

/** The same for an error of any kind: the database's own errors are named by their number only. */
export function safeMessage(e: unknown): string {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown };
  if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return `The database refused a step: SQLSTATE ${code}`;
  return typeof message === "string" ? message : "Stopped";
}

/**
 * Runs a program and returns what it printed. Values that must stay private are passed in
 * `env` or `input`, never in `args`: arguments show in the process list and in error text.
 */
export function run(program: string, args: string[], opts: { env?: Record<string, string>; input?: string } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(program, args, { env: { ...process.env, ...opts.env }, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.stdin.on("error", () => {});
    p.stdin.end(opts.input ?? "");
    p.on("close", (code) => {
      if (code === 0) return resolve(out);
      reject(new Error(`${program} ${args[0] ?? ""} stopped with code ${code}${whatIsSafe(`${out}\n${err}`)}`));
    });
  });
}
