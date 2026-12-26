import type { BuiltInVoice } from "./built-in-voice";
import type { ClipRef } from "./voice";

/** Plays one clip; resolves when it ends and rejects when there is no sound to play. */
export async function playClip(voice: BuiltInVoice, clip: ClipRef): Promise<void> {
  const sound = await voice.sound(clip);
  if (!sound) throw new Error("clip");
  const url = URL.createObjectURL(sound);
  try {
    await new Promise<void>((resolve, reject) => {
      const a = new Audio(url);
      a.onended = () => resolve();
      a.onerror = () => reject(new Error("clip"));
      a.play().catch(reject);
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
