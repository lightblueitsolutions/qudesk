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
    for (const k of keys) expect(k).toMatch(/^[a-z_]+(\.[a-z0-9_]+)+$/); // the standard names one with a digit: users.reset_2fa
  });

  it("covers every key in spec 04 §2 (split into finer keys by D-0010, D-0151 and the v6 settings screens, D-0157)", () => {
    const keys = new Set(PERMISSIONS.map((p) => p.key));
    const split: Record<string, string[]> = {
      "users.manage": ["users.view", "users.manage", "users.delete"],
      // v6 §8: one key set per settings screen (D-0157).
      "settings.manage": ["organisation.manage", "general_rules.manage", "retention.manage", "queue_rules.manage", "prompt_rules.manage", "checkout_rules.manage", "booking_rules.manage"],
      "labels.manage": ["terminology.view", "terminology.manage"],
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
    // A branch manager holds every right of the branch's other roles, or could not manage those people (D-0286).
    for (const r of ROLE_TEMPLATES) for (const p of r.permissions) expect(t.branch_manager!.has(p), `${r.key}: ${p}`).toBe(true);
    expect(t.viewer!.has("contacts.view")).toBe(false);
    for (const r of ROLE_TEMPLATES) if (r.key !== "branch_manager" && r.key !== "front_desk" && r.key !== "front_desk_queue") expect(r.permissions).not.toContain("contacts.phone_full");
  });
});
