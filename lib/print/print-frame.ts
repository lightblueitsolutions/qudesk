import { fitPrintPage } from "@/lib/print/fit-page";

/**
 * Prints an 80 mm print page silently through Chrome kiosk printing (03 §13): the page is
 * loaded in a hidden frame and printed from there, so the counter screen stays put. Printed
 * once, and only when it is a print page: anything else (no connection, signed out) says so
 * on the screen instead of on paper (D-0288).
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
    f.onload = null;
    const doc = frameDocument(f);
    if (!doc || (html === undefined && !doc.querySelector(".qd-printpage"))) {
      f.remove();
      window.dispatchEvent(new Event(PRINT_FAILED));
      return;
    }
    try {
      await doc.fonts?.ready;
      fitPrintPage(doc);
      f.contentWindow?.focus();
      f.contentWindow?.print();
    } finally {
      setTimeout(() => f.remove(), 60_000);
    }
  };
  document.body.appendChild(f);
}

/** Tells the screen that nothing was printed; the page frame shows it. */
export const PRINT_FAILED = "qd-print-failed";

/** Null when the frame holds a page of another origin or one that may not be framed. */
function frameDocument(f: HTMLIFrameElement): Document | null {
  try {
    return f.contentDocument;
  } catch {
    return null;
  }
}

/** The token print page for a visit. */
export const tokenPrintUrl = (visitId: string, reprint = false) => `/print/token/${visitId}${reprint ? "?reprint=1" : ""}`;

/** The pickup slip print page for a pipeline order (03 §13; the name is allowed on a slip). */
export const slipPrintUrl = (orderId: string) => `/print/slip/${orderId}`;

/** Prints a page built on the device (the offline token, 06 §5). */
export const printHtml = (html: string) => printInFrame("about:blank", html);
