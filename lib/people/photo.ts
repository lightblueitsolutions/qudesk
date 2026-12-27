/** Reading a photo on the device (v8.1 §7.2, D-0465): cut to a square, made small, and only the picture kept (no place, no camera). */
const SIDE = 288; // twice the largest size it is shown at, and twice again for sharp screens
const LEAST = 160;
const MOST_BYTES = 2 * 1024 * 1024;

export type PhotoFault = "invalid_photo" | "photo_too_large" | "photo_too_small";

/** The largest square in the middle of a picture. */
export const middleSquare = (w: number, h: number) => { const side = Math.min(w, h); return { x: Math.floor((w - side) / 2), y: Math.floor((h - side) / 2), side }; };

export async function squarePhoto(file: File): Promise<{ photo: string } | { fault: PhotoFault }> {
  if (!["image/jpeg", "image/png"].includes(file.type)) return { fault: "invalid_photo" };
  if (file.size > MOST_BYTES) return { fault: "photo_too_large" };
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) return { fault: "invalid_photo" };
  const { x, y, side } = middleSquare(picture.width, picture.height);
  if (side < LEAST) return { fault: "photo_too_small" };
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIDE;
  const pen = canvas.getContext("2d");
  if (!pen) return { fault: "invalid_photo" };
  pen.fillStyle = "white"; // behind a see-through PNG
  pen.fillRect(0, 0, SIDE, SIDE);
  pen.drawImage(picture, x, y, side, side, 0, 0, SIDE, SIDE);
  return { photo: canvas.toDataURL("image/jpeg", 0.85).split(",")[1] ?? "" };
}
