/**
 * The Workspaces group of the menu (ux-spec §4.4): one sub-item per counter screen or hall
 * desk the user can work at, in a fixed order, with the 2-to-3-character code shown when
 * the menu is collapsed. Pure, so the rules are unit-tested.
 */
import type { T } from "@/lib/labels/format";
import type { NavIcon } from "./menu";

export interface WorkspaceRow {
  kind: "counter" | "hall";
  id: string;
  name: string | null;
  type: "front_desk" | "service" | "touchpoint" | "pipeline" | "hall";
  provider_name: string | null;
  count: number;
}

export interface WorkspaceItem {
  id: string;
  href: string;
  label: string;
  sub: string;
  icon: NavIcon;
  code: string;
  count: number;
}

const ORDER = ["front_desk", "hall", "service", "touchpoint", "pipeline"] as const;
const ICON: Record<WorkspaceRow["type"], NavIcon> = {
  front_desk: "monitor", hall: "users", service: "user", touchpoint: "circle-check", pipeline: "columns-3",
};
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** "Desk 2" → "D2"; "Document check" → "DC"; "Reception" → "RE"; a pipeline adds E or S. */
export function baseCode(name: string, pipelineSuffix?: "E" | "S"): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const num = /\d+$/.exec(name.trim())?.[0];
  let code: string;
  if (num && words.length > 1) code = `${words[0]![0]}${num}`;
  else if (words.length >= 2) code = `${words[0]![0]}${words[1]![0]}`;
  else code = (words[0] ?? "?").slice(0, 2);
  code = code.toUpperCase();
  if (pipelineSuffix) code = `${code[0]}${pipelineSuffix}`;
  return code;
}

/** Codes for a list of names; duplicates get a third character from the next letter of the name. */
export function workspaceCodes(names: { name: string; suffix?: "E" | "S" }[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const n of names) {
    let code = baseCode(n.name, n.suffix);
    if (seen.has(code)) {
      const letters = n.name.replace(/[^A-Za-z]/g, "").toUpperCase();
      let i = 1;
      while (seen.has(code.slice(0, 2) + (letters[i] ?? String(i))) && i < letters.length + 9) i++;
      code = code.slice(0, 2) + (letters[i] ?? String(i));
    }
    seen.add(code);
    out.push(code);
  }
  return out;
}

export function buildWorkspaces(rows: WorkspaceRow[], t: T): WorkspaceItem[] {
  const sorted = [...rows].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type) || natural(a.name ?? "", b.name ?? ""));
  const firstName = (n: string | null) => (n ?? "").trim().split(/\s+/)[0] ?? "";
  const labels = sorted.map((r) =>
    r.kind === "hall"
      ? { label: `Hall desk · ${r.name ?? t.word("hall")}`, sub: t.word("queue_operator") }
      : r.type === "service" && r.provider_name
        ? { label: `${r.name} · ${firstName(r.provider_name)}`, sub: t.word("counter_type.service") }
        : { label: r.name ?? "", sub: t.word(`counter_type.${r.type}` as Parameters<T["word"]>[0]) },
  );
  const codes = workspaceCodes(sorted.map((r) => ({ name: r.kind === "hall" ? "Hall desk" : r.name ?? "" })));
  return sorted.map((r, i) => ({
    id: r.id,
    href: r.kind === "hall" ? `/w/hall/${r.id}` : `/w/${r.id}`,
    label: labels[i]!.label,
    sub: labels[i]!.sub,
    icon: ICON[r.type],
    code: codes[i]!,
    count: r.count,
  }));
}
