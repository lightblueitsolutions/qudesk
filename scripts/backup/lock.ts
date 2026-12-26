import fs from "node:fs";
import path from "node:path";
import { run } from "./run";

/** Short passwords can be guessed by a machine; the password manager makes a long one. */
export const SHORTEST_PASSWORD = 24;

const gpg = (password: string, args: string[]) => {
  const p = password.trim();
  if (p.length < SHORTEST_PASSWORD) throw new Error(`BACKUP_ENCRYPTION_PASSWORD is missing or shorter than ${SHORTEST_PASSWORD} characters`);
  return run("gpg", ["--batch", "--yes", "--quiet", "--no-symkey-cache", "--pinentry-mode", "loopback", "--passphrase-fd", "0", ...args], { input: `${p}\n` });
};

/** Packs a folder into one file that only the password opens (AES-256, slow key, tamper-evident). */
export async function lock(dir: string, file: string, password: string) {
  const tar = `${file}.tar`;
  try {
    await run("tar", ["-C", dir, "-cf", tar, "."]);
    await gpg(password, ["--symmetric", "--cipher-algo", "AES256", "--s2k-mode", "3", "--s2k-digest-algo", "SHA512", "--s2k-count", "65011712", "--compress-algo", "none", "--output", file, tar]);
  } finally {
    fs.rmSync(tar, { force: true });
  }
}

export async function unlock(file: string, dir: string, password: string) {
  fs.mkdirSync(dir, { recursive: true });
  const tar = path.join(dir, "..", `${path.basename(dir)}.tar`);
  try {
    await gpg(password, ["--decrypt", "--output", tar, file]);
    await run("tar", ["-C", dir, "-xf", tar]);
  } finally {
    fs.rmSync(tar, { force: true });
  }
}
