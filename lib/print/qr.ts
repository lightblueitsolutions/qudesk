import "server-only";

import qrcode from "qrcode-generator";

/** An inline SVG QR code (no external assets, 03 §13). Error correction M. */
export function qrSvg(text: string, cellSize = 3): string {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize, margin: 0, scalable: true });
}
