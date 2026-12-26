/**
 * Puts the files of the app where the TVs fetch them (D-0401, D-0402). Runs on `main` only,
 * after each merge: for each file it asks the live app for a place, and uploads what is not
 * there yet. It holds no key: GitHub's pass for this run is the proof.
 *   npx tsx scripts/app-files/publish.ts voice
 *   npx tsx scripts/app-files/publish.ts tv-app-wanted      (prints build=yes or build=no)
 *   npx tsx scripts/app-files/publish.ts tv-app <signed apk>
 */
import fs from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { TV_APP, VOICE_FILES } from "../../lib/app-files/files";
import { AUDIENCE } from "../../lib/app-files/github-proof";
import { builtVoice } from "../voice/fetch";

const APP = process.env.QD_APP_URL ?? "https://www.qudesk.in";
/** The very first time, the live app learns this only from the release that is going up right now. */
const WAIT_MS = 45 * 60_000;

async function pass(): Promise<string> {
  const r = await fetch(`${process.env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${AUDIENCE}`, { headers: { Authorization: `Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } });
  if (!r.ok) throw new Error("GitHub gave no pass for this run");
  return ((await r.json()) as { value: string }).value;
}

export async function place(path: string, o: { now?: () => number; wait?: (ms: number) => Promise<unknown>; pass?: () => Promise<string>; fetch?: typeof fetch } = {}): Promise<string | null> {
  const now = o.now ?? Date.now;
  const until = now() + WAIT_MS;
  for (;;) {
    const r = await (o.fetch ?? fetch)(`${APP}/api/jobs/app-files`, {
      method: "POST", redirect: "manual", headers: { "Content-Type": "application/json", Authorization: `Bearer ${await (o.pass ?? pass)()}` }, body: JSON.stringify({ path }),
    }).catch(() => null);
    if (r?.ok) {
      const a = (await r.json()) as { there: boolean; url?: string };
      return a.there ? null : a.url!;
    }
    // Refused for good: waiting changes nothing.
    if (r && [400, 403].includes(r.status)) throw new Error(`The app refused ${path} (${r.status})`);
    if (now() > until) throw new Error(`The app gave no place for ${path} (${r?.status ?? "no answer"})`);
    await (o.wait ?? sleep)(30_000);
  }
}

async function put(path: string, type: string, bytes: () => Promise<Uint8Array<ArrayBuffer>>) {
  const url = await place(path);
  if (!url) return console.log(`${path}: there already`);
  await upload(url, type, await bytes());
  console.log(`${path}: added`);
}

export async function upload(url: string, type: string, bytes: Uint8Array<ArrayBuffer>) {
  const r = await fetch(url, { method: "PUT", headers: { "Content-Type": type, "Cache-Control": "max-age=31536000" }, body: bytes });
  if (!r.ok) throw new Error(`A file was not taken (${r.status})`);
}

async function main() {
  const [what, apk] = process.argv.slice(2);
  if (what === "voice") for (const [l, f] of Object.entries(VOICE_FILES)) await put(f.path, "application/octet-stream", () => builtVoice(l));
  else if (what === "tv-app-wanted") console.log(`build=${(await place(TV_APP.path)) ? "yes" : "no"}`);
  else if (what === "tv-app" && apk) await put(TV_APP.path, "application/vnd.android.package-archive", async () => new Uint8Array(fs.readFileSync(apk)));
  else throw new Error("publish.ts voice | publish.ts tv-app-wanted | publish.ts tv-app <signed apk>");
}
if (import.meta.filename === process.argv[1]) void main().catch((e: Error) => { console.error(e.message); process.exit(1); });
