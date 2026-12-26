/**
 * CI words check (spec 07 §6 guard 7, 02 §5.1).
 *
 * Fails when a generic-pack word (any label value, singular or plural) is written
 * literally in interface text under app/ or components/. Tenant-facing nouns must go
 * through the label helper (`t("Book {token}")`), so a tenant that renames a word sees
 * its own word everywhere.
 *
 * What is scanned: JSX text, and string or template literals that read as prose (they
 * contain a space or start with a capital letter). Placeholders like {token} are removed
 * first. Code keys ("front_desk", "/bookings") are not prose and are skipped, as are
 * className values and imports. A line ending in `// words-ok: <reason>` is exempt; use it
 * only for text that is not a tenant noun (and say why).
 *
 * The word list is read from lib/labels/generic-pack.ts, so it stays in step with the pack.
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { GENERIC_PACK } from "../../lib/labels/generic-pack";

const ROOT = path.resolve(__dirname, "../..");
const DIRS = process.argv.slice(2).length ? process.argv.slice(2) : ["app", "components", "lib/nav", "lib/console"];

const SKIP_ATTRS = new Set([
  "className", "key", "href", "id", "type", "name", "role", "src", "rel", "method", "target",
  "htmlFor", "autoComplete", "inputMode", "variant", "size", "icon", "as", "lang", "dir",
  "media", "sizes", "pattern", "form", "tone", "testId", "data-testid", "prefetch", "align",
]);
const SKIP_CALLS = new Set(["cn", "clsx", "cva", "require", "redirect", "push", "replace", "revalidatePath", "matchMedia", "getElementById", "querySelector", "fetch", "startsWith", "endsWith", "includes", "localStorage.getItem", "localStorage.setItem"]);

function buildMatchers() {
  const words = new Set<string>();
  for (const forms of Object.values(GENERIC_PACK)) {
    words.add(forms.singular);
    words.add(forms.plural);
  }
  return [...words]
    .sort((a, b) => b.length - a.length)
    .map((w) => ({ word: w, re: new RegExp(`(^|[^A-Za-z])${w.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&")}(?![A-Za-z])`, "i") }));
}
const MATCHERS = buildMatchers();

export interface Finding { file: string; line: number; text: string; word: string }

function isProse(s: string) {
  return /\s/.test(s.trim()) || /^[A-Z]/.test(s.trim());
}

export function scanText(text: string): string | null {
  const cleaned = text.replace(/\{[A-Za-z_.]+\}/g, " ");
  for (const m of MATCHERS) if (m.re.test(cleaned)) return m.word;
  return null;
}

function calleeName(expr: ts.LeftHandSideExpression): string {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return `${calleeName(expr.expression)}.${expr.name.text}`.replace(/^.*\.(?=[^.]+\.[^.]+$)/, "");
  return "";
}

export function scanSource(file: string, source: string): Finding[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lines = source.split("\n");
  const findings: Finding[] = [];

  const report = (node: ts.Node, text: string) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    if (/\/\/\s*words-ok\b/.test(lines[line] ?? "")) return;
    const word = scanText(text);
    if (word) findings.push({ file, line: line + 1, text: text.trim().slice(0, 80), word });
  };

  const skipped = (node: ts.Node): boolean => {
    let p: ts.Node | undefined = node.parent;
    while (p) {
      if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isTypeNode(p)) return true;
      if (ts.isJsxAttribute(p)) return SKIP_ATTRS.has(p.name.getText(sf)) || p.name.getText(sf).startsWith("data-") || p.name.getText(sf).startsWith("aria-describedby");
      if (ts.isCallExpression(p) && SKIP_CALLS.has(calleeName(p.expression))) return true;
      if (ts.isPropertyAssignment(p) && p.name === node) return true;
      if (ts.isElementAccessExpression(p)) return true;
      if (ts.isCaseClause(p) || ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(p.operatorToken.kind)) return true;
      if (ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p) || ts.isFunctionLike(p) || ts.isSourceFile(p)) return false;
      p = p.parent;
    }
    return false;
  };

  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) {
      if (node.getText(sf).trim()) report(node, node.getText(sf));
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (isProse(node.text) && !skipped(node)) report(node, node.text);
    } else if (ts.isTemplateExpression(node)) {
      const parts = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(" ");
      if (isProse(parts) && !skipped(node)) report(node, parts);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return findings;
}

function walk(dir: string, out: string[]) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (/\.(tsx?|mts)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(p);
  }
}

if (require.main === module) {
  const files: string[] = [];
  for (const d of DIRS) walk(path.join(ROOT, d), files);
  // Server actions live in their module folder (lib/<module>/*actions.ts, §4.3); their
  // messages reach the screen, so they stay in scope of this check.
  if (!process.argv.slice(2).length) {
    const lib: string[] = [];
    walk(path.join(ROOT, "lib"), lib);
    files.push(...lib.filter((f) => /actions\.ts$/.test(f)));
  }
  const all = files.flatMap((f) => scanSource(path.relative(ROOT, f), fs.readFileSync(f, "utf8")));
  if (all.length) {
    console.error(`Words check failed: ${all.length} literal label word(s) found. Use the label helper (t("... {key} ...")).\n`);
    for (const f of all) console.error(`  ${f.file}:${f.line}  "${f.word}"  in: ${f.text}`);
    process.exit(1);
  }
  console.log(`Words check passed (${files.length} files, ${MATCHERS.length} words).`);
}
