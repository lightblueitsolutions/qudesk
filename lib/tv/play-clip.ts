/** Plays one sound; resolves when it ends and rejects when it cannot be played. */
export async function playSound(sound: Blob): Promise<void> {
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
