import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "./catalogue";
import { REPORT_ORDER, reportKey } from "./reports";
import { ROLE_TEMPLATES } from "./templates";

const SPEC_04_KEYS = `bookings.view bookings.create bookings.edit bookings.cancel bookings.no_mobile
visits.view visits.create visits.walk_in visits.checkout visits.reprint calls.create calls.manage calls.out_of_order
transfers.create returning.create direct_tokens.create touches.create orders.create orders.advance orders.otc_token
tags.assign tags.manage caps.override events.correct contacts.view contacts.phone_full contacts.manage
shifts.manage counters.manage halls.manage pipelines.manage displays.manage users.manage roles.manage settings.manage labels.manage
booking_links.manage messaging.manage live.view reports.view reports.export audit.view audit.export privacy.manage`.split(/\s+/);

describe("permission catalogue", () => {
  it("has unique, well-formed keys", () => {
    const keys = PERMISSIONS.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(k).toMatch(/^[a-z_]+(\.[a-z_]+)+$/);
  });

  it("covers every key in spec 04 §2 (users.manage and reports.export are split into finer keys, D-0010, D-0151)", () => {
    const keys = new Set(PERMISSIONS.map((p) => p.key));
    const split: Record<string, string[]> = {
      "users.manage": ["users.view", "users.create", "users.edit", "users.deactivate"],
      // One export key per report (D-0151).
      "reports.export": REPORT_ORDER.map((id) => reportKey(id, "export")),
    };
    for (const k of SPEC_04_KEYS) {
      if (split[k]) for (const s of split[k]) expect(keys.has(s), s).toBe(true);
      else expect(keys.has(k), k).toBe(true);
    }
  });

  it("matches the access matrix for template roles (04 §3)", () => {
    const t = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, new Set(r.permissions)]));
    expect(t.front_desk!.has("visits.walk_in")).toBe(true);
    expect(t.front_desk!.has("calls.create")).toBe(false);
    expect(t.front_desk_queue!.has("calls.manage")).toBe(true);
    expect(t.provider!.has("direct_tokens.create")).toBe(true);
    expect(t.provider!.has("visits.walk_in")).toBe(false); // only the front desk issues walk-ins (10 §2 #17)
    expect(t.touchpoint!.has("touches.create")).toBe(true);
    expect(t.touchpoint!.has("visits.walk_in")).toBe(false); // #33
    expect(t.branch_manager!.has("direct_tokens.create")).toBe(false);
    expect(t.branch_manager!.has("touches.create")).toBe(false);
    expect(t.viewer!.has("contacts.view")).toBe(false);
    for (const r of ROLE_TEMPLATES) if (r.key !== "branch_manager" && r.key !== "front_desk" && r.key !== "front_desk_queue") expect(r.permissions).not.toContain("contacts.phone_full");
  });
});
