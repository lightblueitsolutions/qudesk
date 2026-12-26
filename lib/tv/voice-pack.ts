/**
 * The built-in voice of one language in one file (D-0401): four letters "QDV1", the length of
 * the list, the list (JSON), then the sound of every clip one after the other. One file is one
 * download for a TV, whole or not at all, and a browser that needs four clips reads only those.
 */
export interface PackList { language: string; voice: string; clips: Record<string, [offset: number, length: number, text: string]> }

const MAGIC = "QDV1";
export const HEAD_BYTES = 8;

export function writePack(o: { language: string; voice: string; clips: { key: string; text: string; sound: Uint8Array }[] }): Uint8Array<ArrayBuffer> {
  const list: PackList = { language: o.language, voice: o.voice, clips: {} };
  let at = 0;
  for (const c of o.clips) {
    list.clips[c.key] = [at, c.sound.length, c.text];
    at += c.sound.length;
  }
  const json = new TextEncoder().encode(JSON.stringify(list));
  const out = new Uint8Array(HEAD_BYTES + json.length + at);
  out.set(new TextEncoder().encode(MAGIC));
  new DataView(out.buffer).setUint32(4, json.length, true);
  out.set(json, HEAD_BYTES);
  for (const c of o.clips) out.set(c.sound, HEAD_BYTES + json.length + list.clips[c.key]![0]);
  return out;
}

/** The list from the first bytes of a pack, and where the sound starts. Throws on anything else. */
export function readList(first: Uint8Array): { list: PackList; soundAt: number } {
  const size = first.length >= HEAD_BYTES ? new DataView(first.buffer, first.byteOffset, first.byteLength).getUint32(4, true) : 0;
  if (new TextDecoder().decode(first.subarray(0, 4)) !== MAGIC || first.length < HEAD_BYTES + size) throw new Error("not a voice pack");
  return { list: JSON.parse(new TextDecoder().decode(first.subarray(HEAD_BYTES, HEAD_BYTES + size))) as PackList, soundAt: HEAD_BYTES + size };
}
