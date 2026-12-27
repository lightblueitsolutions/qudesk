import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SETTINGS_SCREENS, headOf } from "./screens";

const DIR = "app/(app)/settings";

describe("every settings screen has a page (D-0474)", () => {
  it("a screen that is not a list of rules has its own folder, which opens that very screen", () => {
    const own = SETTINGS_SCREENS.filter((s) => headOf(s) !== "rule" || s.id === "messaging").map((s) => s.id).filter((id) => id !== "shifts");
    expect(own.filter((id) => !existsSync(`${DIR}/${id}/page.tsx`))).toEqual([]);
    for (const id of own) expect(readFileSync(`${DIR}/${id}/page.tsx`, "utf8")).toContain(`settingsPage("${id}"`);
  });
  it("no folder stands for a screen that does not exist", () => {
    const folders = readdirSync(DIR, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith("[")).map((d) => d.name);
    expect(folders.filter((f) => !SETTINGS_SCREENS.some((s) => s.id === f))).toEqual([]);
  });
});
