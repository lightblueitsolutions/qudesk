/**
 * Label resolution and placeholder formatting.
 *
 * A `Labels` object is the fully resolved word set for one request: platform default,
 * then pack, then organisation override, then location override (spec 02 §5.1). The
 * resolver that builds it from the database lives in `lib/labels/server.ts`; this module
 * is pure so it can run on the server, in the browser and in tests.
 *
 * Placeholders in interface strings:
 *   {token}          singular, first letter lowered when it reads as a common noun
 *   {Token}          singular, first letter capitalised (start of a sentence)
 *   {token_plural}   plural, first letter lowered
 *   {Token_plural}   plural, capitalised
 *   {minutes}, {counter_name}, ...  any other value passed in `values`
 *
 * Lowering keeps sentence case ("Book token") for words such as "Token", but leaves
 * acronyms and names alone ("KYC desk" stays "KYC desk"). See decision-log D-0006.
 */
import { GENERIC_PACK, isLabelKey, type LabelForms, type LabelKey } from "./generic-pack";

export type Labels = Record<LabelKey, LabelForms>;

export type LabelOverrides = Partial<Record<LabelKey, Partial<LabelForms>>>;

/** Applies override layers (least specific first) on top of the generic pack. */
export function resolveLabels(...layers: (LabelOverrides | null | undefined)[]): Labels {
  const out = {} as Labels;
  for (const key of Object.keys(GENERIC_PACK) as LabelKey[]) {
    let forms: LabelForms = { ...GENERIC_PACK[key] };
    for (const layer of layers) {
      const o = layer?.[key];
      if (!o) continue;
      forms = {
        singular: o.singular?.trim() || forms.singular,
        plural: o.plural?.trim() || o.singular?.trim() || forms.plural,
      };
    }
    out[key] = forms;
  }
  return out;
}

export const GENERIC_LABELS: Labels = resolveLabels();

/** Lower the first letter unless the word starts with an acronym ("KYC desk") or is a single letter. */
export function lowerFirst(word: string): string {
  if (word.length < 2) return word;
  const [a, b] = [word[0]!, word[1]!];
  if (b === b.toUpperCase() && b !== b.toLowerCase()) return word; // acronym: KYC, ID
  return a.toLowerCase() + word.slice(1);
}

export function upperFirst(word: string): string {
  if (!word) return word;
  return word[0]!.toUpperCase() + word.slice(1);
}

const PLACEHOLDER = /\{([A-Za-z_.]+)\}/g;

export type FormatValues = Record<string, string | number>;

/**
 * Resolves `{placeholders}` in an interface string. Unknown placeholders are left
 * visible (never silently blank) so a missing value is caught in review and tests.
 */
export function formatText(template: string, labels: Labels, values: FormatValues = {}): string {
  return template.replace(PLACEHOLDER, (whole, raw: string) => {
    if (Object.prototype.hasOwnProperty.call(values, raw)) return String(values[raw]);
    const plural = raw.endsWith("_plural");
    const name = plural ? raw.slice(0, -"_plural".length) : raw;
    const capital = name[0] === name[0]?.toUpperCase();
    const key = capital ? name[0]!.toLowerCase() + name.slice(1) : name;
    if (!isLabelKey(key)) return whole;
    const forms = labels[key];
    const word = plural ? forms.plural : forms.singular;
    return capital ? upperFirst(word) : lowerFirst(word);
  });
}

/** Builds a bound formatter for one request's labels. */
export function createT(labels: Labels) {
  const t = (template: string, values?: FormatValues) => formatText(template, labels, values);
  /** The bare label in its stored case, e.g. for a column header or a menu item. */
  t.word = (key: LabelKey, plural = false) => (plural ? labels[key].plural : labels[key].singular);
  t.labels = labels;
  return t;
}

export type T = ReturnType<typeof createT>;
