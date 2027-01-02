/**
 * The built-in voice, folder to file and back (D-0401).
 *   npx tsx scripts/voice/pack.ts pack <folder> <language> <voice name> <out folder>
 *     reads <folder>/texts.json ({ key: text }) and <folder>/<key>.mp3, writes the pack and
 *     changes that language in lib/app-files/voice.json
 *   npx tsx scripts/voice/pack.ts unpack <pack file> <folder>
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readList, writePack } from "../../lib/tv/voice-pack";
import type { VoiceFile } from "../../lib/app-files/files";

const LIST = path.join(import.meta.dirname, "../../lib/app-files/voice.json");

export function packFolder(folder: string, language: string, voice: string, outFolder: string): VoiceFile {
  const texts = JSON.parse(fs.readFileSync(path.join(folder, "texts.json"), "utf8")) as Record<string, string>;
  const bytes = writePack({ language, voice, clips: Object.entries(texts).map(([key, text]) => ({ key, text, sound: fs.readFileSync(path.join(folder, `${key}.mp3`)) })) });
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const file: VoiceFile = { path: `voice/${language}-${sha256.slice(0, 16)}.qdv`, sha256, bytes: bytes.length, listBytes: readList(bytes).soundAt };
  fs.mkdirSync(path.join(outFolder, "voice"), { recursive: true });
  fs.writeFileSync(path.join(outFolder, file.path), bytes);
  return file;
}

export function unpackFile(file: string, folder: string) {
  const bytes = fs.readFileSync(file);
  const { list, soundAt } = readList(bytes);
  for (const [key, [at, size]] of Object.entries(list.clips)) {
    if (!/^[a-z]+\/[a-z0-9_]+$/.test(key)) throw new Error(`a clip has the odd name ${key}`);
    fs.mkdirSync(path.join(folder, path.dirname(key)), { recursive: true });
    fs.writeFileSync(path.join(folder, `${key}.mp3`), bytes.subarray(soundAt + at, soundAt + at + size));
  }
  fs.writeFileSync(path.join(folder, "texts.json"), JSON.stringify(Object.fromEntries(Object.entries(list.clips).map(([k, v]) => [k, v[2]]))));
  fs.writeFileSync(path.join(folder, "voice.txt"), list.voice);
}

if (import.meta.filename === process.argv[1]) {
  const [what, ...a] = process.argv.slice(2);
  if (what === "pack" && a.length === 4) {
    const file = packFolder(a[0]!, a[1]!, a[2]!, a[3]!);
    const all = fs.existsSync(LIST) ? (JSON.parse(fs.readFileSync(LIST, "utf8")) as Record<string, VoiceFile>) : {};
    fs.writeFileSync(LIST, `${JSON.stringify({ ...all, [a[1]!]: file }, null, 2)}\n`);
    console.log(file.path);
  } else if (what === "unpack" && a.length === 2) unpackFile(a[0]!, a[1]!);
  else throw new Error("pack <folder> <language> <voice name> <out folder> | unpack <pack file> <folder>");
}
