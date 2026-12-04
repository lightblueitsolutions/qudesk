/**
 * Style guard (ux-spec §2, §14.2): components and screens use design tokens only.
 * Fails on raw hex colours, raw rgb()/hsl() colours, and Tailwind arbitrary values that
 * carry a raw colour, pixel size or spacing (e.g. `bg-[#fff]`, `text-[13px]`, `p-[7px]`)
 * in app/ and components/. Token files under app/styles/ are the only place raw values live.
 * Arbitrary values that reference a token (`w-[var(--sb-width)]`) are allowed.
 * A line ending in `// style-ok: <reason>` is exempt (e.g. an SVG asset path).
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const DIRS = ["app", "components"];
const EXCLUDE = [path.join("app", "styles"), path.join("app", "globals.css")];

const RULES: { name: string; re: RegExp }[] = [
  { name: "raw hex colour", re: /(?<![&\w])#[0-9a-fA-F]{3,8}\b(?![\w-])/ },
  { name: "raw rgb/hsl colour", re: /\b(?:rgba?|hsla?)\(\s*\d/ },
  { name: "arbitrary px value", re: /\b[a-z-]+-\[-?\d+(?:\.\d+)?px\]/ },
  { name: "arbitrary colour value", re: /\b[a-z-]+-\[#[0-9a-fA-F]+\]/ },
];

export function scanLine(line: string): string | null {
  if (/\/\/\s*style-ok\b|\/\*\s*style-ok\b/.test(line)) return null;
  for (const r of RULES) if (r.re.test(line)) return r.name;
  return null;
}

function walk(dir: string, out: string[]) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (EXCLUDE.some((x) => path.relative(ROOT, p).startsWith(x))) continue;
    if (e.isDirectory()) walk(p, out);
    else if (/\.(tsx?|css)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
}

if (require.main === module) {
  const files: string[] = [];
  for (const d of DIRS) walk(path.join(ROOT, d), files);
  const problems: string[] = [];
  for (const f of files) {
    fs.readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      const hit = scanLine(line);
      if (hit) problems.push(`  ${path.relative(ROOT, f)}:${i + 1}  ${hit}: ${line.trim().slice(0, 100)}`);
    });
  }
  if (problems.length) {
    console.error(`Style check failed: use design tokens, not raw values.\n${problems.join("\n")}`);
    process.exit(1);
  }
  console.log(`Style check passed (${files.length} files).`);
}
