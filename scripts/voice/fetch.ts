/**
 * The built-in voice as it was built, always checked against its checksum in
 * lib/app-files/voice.json: `npx tsx scripts/voice/fetch.ts <folder>` writes <folder>/voice/<file>.
 * Three places, in this order: where the TVs fetch it, the run of "Voice clips" that built it
 * (kept 90 days), and for the first voice the commit that still held its clips one by one.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VOICE_FILES } from "../../lib/app-files/files";
import { packFolder } from "./pack";

const APP = process.env.QD_APP_URL ?? "https://www.qudesk.in";
const ACTIONS = "https://api.github.com/repos/lightblueitsolutions/qudesk/actions/artifacts";
/** A commit of `main` that holds the clips under public/voice/system. */
const FIRST = "2167a7594d1351e71261b4f09c23e2efc0042cda";
const FIRST_VOICE: Record<string, string> = { en: "en_US-lessac-medium", ml: "ml_IN-meera-medium" };

type Bytes = Uint8Array<ArrayBuffer>;
const right = (b: Bytes, sha256: string) => createHash("sha256").update(b).digest("hex") === sha256;

async function fromTvs(file: string): Promise<Bytes | null> {
  const r = await fetch(`${APP}/api/jobs/app-files?path=${encodeURIComponent(file)}`, { signal: AbortSignal.timeout(60_000) });
  return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
}

/** Any run may use this name, a stranger's too: the first file with the right checksum counts. */
async function fromRun(file: string, sha256: string): Promise<Bytes | null> {
  if (!process.env.GH_TOKEN) return null;
  const headers = { Authorization: `Bearer ${process.env.GH_TOKEN}` };
  const list = await fetch(`${ACTIONS}?name=${encodeURIComponent(path.basename(file))}`, { headers });
  if (!list.ok) return null;
  const runs = ((await list.json()) as { artifacts: { expired: boolean; archive_download_url: string }[] }).artifacts.filter((a) => !a.expired);
  for (const run of runs) {
    try {
      const zip = await fetch(run.archive_download_url, { headers });
      if (!zip.ok) continue;
      const packed = Buffer.from(await zip.arrayBuffer());
      const bytes = inFolder((dir) => {
        fs.writeFileSync(path.join(dir, "run.zip"), packed);
        return new Uint8Array(execFileSync("unzip", ["-p", path.join(dir, "run.zip"), path.basename(file)], { maxBuffer: 1 << 28 }));
      });
      if (right(bytes, sha256)) return bytes;
    } catch { /* the next one */ }
  }
  return null;
}

function fromFirstCommit(language: string): Bytes | null {
  if (!FIRST_VOICE[language]) return null;
  return inFolder((dir) => {
    const git = (...a: string[]) => execFileSync("git", a, { cwd: import.meta.dirname, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
    try { git("cat-file", "-e", FIRST); } catch { git("fetch", "--depth", "1", "origin", FIRST); }
    const tree = `public/voice/system/${language}`;
    execFileSync("tar", ["-x", "-C", dir], { input: git("-C", "../..", "archive", FIRST, tree, "scripts/voice/clips.py") });
    const texts = execFileSync("python3", ["-I", "-c",
      "import json, runpy, sys; print(json.dumps(dict(runpy.run_path(sys.argv[1])['clips'](sys.argv[2])), ensure_ascii=False))",
      path.join(dir, "scripts/voice/clips.py"), language], { env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    fs.writeFileSync(path.join(dir, tree, "texts.json"), texts);
    return new Uint8Array(fs.readFileSync(path.join(dir, packFolder(path.join(dir, tree), language, FIRST_VOICE[language]!, dir).path)));
  });
}

function inFolder<T>(run: (dir: string) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qd-voice-"));
  try { return run(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

export async function builtVoice(language: string): Promise<Bytes> {
  const file = VOICE_FILES[language]!;
  for (const from of [() => fromTvs(file.path), () => fromRun(file.path, file.sha256), async () => fromFirstCommit(language)]) {
    const bytes = await from().catch(() => null);
    if (bytes && right(bytes, file.sha256)) return bytes;
  }
  throw new Error(`${file.path} was found nowhere`);
}

async function main() {
  const folder = process.argv[2];
  if (!folder) throw new Error("fetch.ts <folder>");
  for (const [language, f] of Object.entries(VOICE_FILES)) {
    const to = path.join(folder, f.path);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, await builtVoice(language));
    console.log(to);
  }
}
if (import.meta.filename === process.argv[1]) void main().catch((e: Error) => { console.error(e.message); process.exit(1); });
