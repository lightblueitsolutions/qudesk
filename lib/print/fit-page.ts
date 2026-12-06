/**
 * Sizes the printed page to the slip itself: 80 mm wide and exactly as tall as the content
 * (03 §13). Chrome ignores `size: 80mm auto` (only one keyword or two lengths are valid), so
 * a fixed rule would fall back to the printer's default paper (A4 or Letter). Measuring the
 * slip and adding the rule through a constructed style sheet works with the strict content
 * security policy and in the normal print dialog, kiosk printing, a thermal driver or a PDF.
 */
export const PAPER_MM = 80;
const PX_PER_MM = 96 / 25.4;
const SLACK_MM = 2;

/** The page rule for content `heightPx` tall (CSS pixels), never shorter than 40 mm. */
export function pageRule(heightPx: number): string {
  const mm = Math.max(40, Math.ceil(heightPx / PX_PER_MM + SLACK_MM));
  return `@page { size: ${PAPER_MM}mm ${mm}mm; margin: 0; }`;
}

const applied = new WeakMap<Document, CSSStyleSheet>();

/** Measures the slip in `doc` and sets its page size; safe to call again. */
export function fitPrintPage(doc: Document): void {
  const view = doc.defaultView;
  if (!view || typeof view.CSSStyleSheet !== "function") return;
  const slip = doc.querySelector<HTMLElement>(".qd-printpage") ?? doc.body;
  if (!slip) return;
  const rule = pageRule(slip.getBoundingClientRect().height);
  let sheet = applied.get(doc);
  if (!sheet) {
    sheet = new view.CSSStyleSheet();
    applied.set(doc, sheet);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
  }
  sheet.replaceSync(rule);
}
