import { fitPrintPage } from "@/lib/print/fit-page";

/**
 * Prints an 80 mm print page silently through Chrome kiosk printing (03 §13): the page is
 * loaded in a hidden frame and printed from there, so the counter screen stays put.
 */
export function printInFrame(url: string, html?: string) {
  const f = document.createElement("iframe");
  f.style.position = "fixed";
  f.style.width = "0";
  f.style.height = "0";
  f.style.border = "0";
  f.setAttribute("aria-hidden", "true");
  if (html !== undefined) f.srcdoc = html;
  else f.src = url;
  f.onload = async () => {
    try {
      const doc = f.contentDocument;
      if (doc) {
        await doc.fonts?.ready;
        fitPrintPage(doc);
      }
      f.contentWindow?.focus();
      f.contentWindow?.print();
    } finally {
      setTimeout(() => f.remove(), 60_000);
    }
  };
  document.body.appendChild(f);
}

/** The token print page for a visit. */
export const tokenPrintUrl = (visitId: string, reprint = false) => `/print/token/${visitId}${reprint ? "?reprint=1" : ""}`;

/** The pickup slip print page for a pipeline order (03 §13; the name is allowed on a slip). */
export const slipPrintUrl = (orderId: string) => `/print/slip/${orderId}`;

/** Prints a page built on the device (the offline token, 06 §5). */
export const printHtml = (html: string) => printInFrame("about:blank", html);
