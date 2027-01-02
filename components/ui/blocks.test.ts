/** The shared blocks of v8.1 §25.8 (D-0461). */
import { readdirSync, readFileSync } from "node:fs";
import { createElement as h, isValidElement } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ActionButton } from "./action-button";
import { DataList, DataTable } from "./data-table";
import { ReservedImage } from "./reserved-image";
import { SkeletonAvatar, SkeletonCard, SkeletonChart, SkeletonRows, SkeletonText } from "./skeleton";
import { PageSkeleton, type PageShape } from "@/components/shell/page-skeleton";
import { runOptimistic, NEVER_EARLY } from "@/lib/ui/optimistic";
import { dismissToast, readToasts, toast } from "@/lib/ui/toast";

describe("skeleton", () => {
  it("every block has the one shimmer style and says nothing to a screen reader", () => {
    for (const el of [h(SkeletonText, {}), h(SkeletonAvatar, {}), h(SkeletonChart, {}), h(SkeletonCard, {})]) {
      const s = html(el);
      expect(s).toContain("qd-skeleton");
      expect(s).toContain("aria-hidden");
    }
  });
  it("rows have the columns of the table they stand for", () => {
    expect(html(h("table", {}, h("tbody", {}, h(SkeletonRows, { rows: 3, columns: 4 })))).match(/<td/g)).toHaveLength(12);
  });
});

describe("loading screens (D-0473)", () => {
  const areas = readdirSync("app/(app)", { recursive: true, encoding: "utf8" });
  it("every area of the menu has its own", () => {
    const own = areas.filter((f) => f.endsWith("loading.tsx")).map((f) => f.slice(0, -"loading.tsx".length));
    expect(areas.filter((f) => f.endsWith("page.tsx") && !own.some((o) => f.startsWith(o)))).toEqual([]);
    // One for everything would show first on a full load, in the wrong shape.
    expect(own).not.toContain("");
  });
  it("the pages outside the menu that read data have one too, and each says once that it is loading", async () => {
    const pages = { setup: import("@/app/setup/loading"), counter: import("@/app/counter/loading"), "connect-ai": import("@/app/connect-ai/allow/loading"), booking: import("@/app/(public)/b/[...address]/loading") };
    for (const [page, file] of Object.entries(pages)) {
      const { default: Loading } = await file;
      const s = html(h(Loading));
      expect(s.replace(/<[^>]*>/g, "").match(/Loading…/g), page).toHaveLength(1);
      expect(s, page).toContain('role="status"');
      expect(s, page).toContain('aria-busy="true"');
    }
  });
  it("each says once that it is loading, and nothing else", () => {
    for (const f of areas.filter((x) => x.endsWith("loading.tsx"))) {
      const shape = readFileSync(`app/(app)/${f}`, "utf8").match(/shape="(\w+)"/)?.[1];
      const s = html(h(PageSkeleton, { shape: shape as PageShape }));
      expect(s.replace(/<[^>]*>/g, "")).toBe("Loading…");
      expect(s).toContain('aria-busy="true"');
      expect(s.match(/qd-skeleton/g)!.length).toBeGreaterThan(8);
    }
  });
});

describe("reserved image", () => {
  it("keeps its place before the picture is there, and loads only when it is near", () => {
    const s = html(h(ReservedImage, { src: "/a.webp", alt: "Logo", width: 80, height: 40 }));
    expect(s).toContain('width="80"');
    expect(s).toContain('height="40"');
    expect(s).toContain('loading="lazy"');
    expect(s).toContain("80/40");
  });
});

describe("data table", () => {
  const rows = [{ id: "a", name: "First" }, { id: "b", name: "Second" }];
  const base = { head: ["Name", ""], keyOf: (r: { id: string }) => r.id, row: (r: { name: string }) => h("td", {}, r.name), empty: "Nothing yet." };
  it("shows grey rows before the first answer, the old rows while a new one comes, and the note when there are none", () => {
    expect(html(h(DataTable<{ id: string; name: string }>, { ...base, rows: null }))).toContain("qd-skeleton");
    const busy = html(h(DataTable<{ id: string; name: string }>, { ...base, rows, busy: true }));
    expect(busy).toContain("First");
    expect(busy).toContain('aria-busy="true"');
    expect(html(h(DataTable<{ id: string; name: string }>, { ...base, rows: [] }))).toContain("Nothing yet.");
  });
  it("a list does the same", () => {
    expect(html(h(DataList<{ id: string; name: string }>, { rows: null, keyOf: base.keyOf, item: (r) => r.name, empty: "Nothing yet." }))).toContain("qd-skeleton");
    expect(html(h(DataList<{ id: string; name: string }>, { rows, keyOf: base.keyOf, item: (r) => r.name, empty: "" })).match(/<li/g)).toHaveLength(2);
  });
});

describe("action button", () => {
  it("sends its fields and its own number with every press", () => {
    const el = h(ActionButton, { action: async () => ({}), fields: { id: "7" }, children: "Remove" });
    expect(isValidElement(el)).toBe(true);
    const s = html(el);
    expect(s).toContain('name="id" value="7"');
    expect(s).toMatch(/name="cid" value="[0-9a-f-]{36}"/);
    expect(s).toContain("Remove");
  });
});

describe("change on the screen first", () => {
  it("shows the change at once, keeps the server's answer, and takes it back when it fails", async () => {
    const seen: string[] = [];
    const set = (s: string) => seen.push(s);
    await runOptimistic({ kind: "note", before: "old", after: "new", set, send: async () => ({ ok: true, value: "server" }), failed: () => {} });
    expect(seen).toEqual(["new", "server"]);
    seen.length = 0;
    const failed = vi.fn();
    await runOptimistic({ kind: "note", before: "old", after: "new", set, send: async () => ({ ok: false, error: "No." }), failed });
    expect(seen).toEqual(["new", "old"]);
    expect(failed).toHaveBeenCalledWith("No.");
    seen.length = 0;
    await runOptimistic({ kind: "note", before: "old", after: "new", set, send: async () => { throw new Error("offline"); }, failed });
    expect(seen).toEqual(["new", "old"]);
  });
  it("refuses what must wait for the server (§25.5)", async () => {
    for (const kind of NEVER_EARLY) {
      const set = vi.fn();
      await expect(runOptimistic({ kind, before: 1, after: 2, set, send: async () => ({ ok: true }), failed: () => {} })).rejects.toThrow(/wait for the server/);
      expect(set).not.toHaveBeenCalled();
    }
  });
});

describe("toasts", () => {
  it("stand in a layer of their own, three at most, and can be closed", () => {
    for (let i = 0; i < 5; i++) toast(`T${i}`);
    expect(readToasts().map((t) => t.text)).toEqual(["T2", "T3", "T4"]);
    dismissToast(readToasts()[0]!.id);
    expect(readToasts()).toHaveLength(2);
  });
});
