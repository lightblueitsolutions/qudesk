import { spawn } from "node:child_process";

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
      // The logs of this repository are public: values in brackets or quotes stay out of them.
      const why = err.trim().split("\n").slice(-4).join(" / ").replace(/\([^)]*\)|"[^"]*"|'[^']*'|\d{5,}/g, "…").slice(0, 400);
      reject(new Error(`${program} ${args[0] ?? ""} stopped with code ${code}: ${why}`));
    });
  });
}
