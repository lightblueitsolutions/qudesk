import { escapeHtml } from "@/lib/format/escape";
import { formatText, GENERIC_LABELS, type FormatValues } from "@/lib/labels/format";

/**
 * The console's pages are plain HTML made on the server: no framework in the browser, so its
 * address serves nothing but these pages (v8.1 §24.9). `html` escapes every value that is not
 * HTML made by `html` itself, so a name can't become a tag. Attributes stand in double quotes.
 */
export class Html {
  constructor(readonly text: string) {}
}
export type Part = Html | string | number | null | undefined | false | Part[];

const put = (v: Part): string =>
  v instanceof Html ? v.text : Array.isArray(v) ? v.map(put).join("") : v === null || v === undefined || v === false ? "" : escapeHtml(v);

export function html(strings: TemplateStringsArray, ...values: Part[]): Html {
  return new Html(strings.reduce((out, s, i) => out + s + (i < values.length ? put(values[i]) : ""), ""));
}
/** HTML from a trusted maker inside QuDesk (the QR code). Never for text that somebody typed. */
export const trusted = (text: string) => new Html(text);

/** The console serves no organisation of its own, so it always uses the generic words. */
export const t = (template: string, values?: FormatValues) => formatText(template, GENERIC_LABELS, values);
