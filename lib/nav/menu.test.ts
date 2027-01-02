import { describe, expect, it } from "vitest";
import { createT, GENERIC_LABELS } from "@/lib/labels/format";
import { isHere } from "./here";
import { buildTenantMenu } from "./menu";
import type { WorkspaceItem } from "./workspaces";

const t = createT(GENERIC_LABELS);
const place = (id: string, type: WorkspaceItem["type"]): WorkspaceItem => ({ id, type, href: `/w/${id}`, name: id, code: id, count: 0 } as unknown as WorkspaceItem);

describe("the left menu (D-0490)", () => {
  it("shows a person only what their rights open", () => {
    const m = buildTenantMenu({ t, can: (k) => k === "bookings.view" });
    expect([m.overview, m.planning, m.reports].map((g) => g.items.map((i) => i.id))).toEqual([[], ["bookings"], []]);
    expect(m.counters.groups).toEqual([]);
  });

  it("shows everything to somebody who may do everything", () => {
    const m = buildTenantMenu({ t, can: () => true });
    expect(m.overview.items.map((i) => i.href)).toEqual(["/today", "/live", "/displays/preview"]);
    expect(m.planning.items.map((i) => i.href)).toEqual(["/bookings", "/shifts", "/register"]);
    expect(m.reports.items).toHaveLength(4);
  });

  it("puts every counter under its type, and a waiting area with the front desks", () => {
    const m = buildTenantMenu({ t, can: () => false, workspaces: [place("r", "front_desk"), place("h", "hall"), place("d", "service"), place("k", "touchpoint"), place("p", "pipeline")] });
    expect(m.counters.groups.map((g) => [g.id, g.items.map((i) => i.id)])).toEqual([["front_desk", ["r", "h"]], ["service", ["d"]], ["pipeline", ["p"]], ["touchpoint", ["k"]]]);
    expect(buildTenantMenu({ t, can: () => false, workspaces: [place("d", "service")] }).counters.groups.map((g) => g.label)).toEqual([null]);
  });

  it("marks a page and what lies under it, not one that begins with the same letters", () => {
    expect(isHere(["/bookings"], "/bookings/list")).toBe(true);
    expect(isHere(["/live"], "/lively")).toBe(false);
  });
});
