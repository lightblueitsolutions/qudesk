import { isValidElement, type CSSProperties, type ReactNode } from "react";

/** The words inside a heading, also when it is made of parts. */
function wordsOf(n: ReactNode): string {
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(wordsOf).join("");
  return isValidElement<{ children?: ReactNode }>(n) ? wordsOf(n.props.children) : "";
}

/**
 * What a <table> needs to show each row as a card on a phone (D-0491): the names of its columns as --h2, --h3 ..., which
 * bundle.css writes above each value. Inside an attribute, so the first drawing is already right and no script runs.
 */
export function asCards(head: readonly ReactNode[]): { className: string; style: CSSProperties } {
  const style: Record<string, string> = {};
  head.forEach((h, i) => {
    const text = wordsOf(h).trim();
    style[`--h${i + 1}`] = text && !/^actions?$/i.test(text) ? `"${text.replace(/["\\\n]/g, "")}"` : "none";
  });
  return { className: "qd-tbl qd-tbl--cards", style: style as CSSProperties };
}
