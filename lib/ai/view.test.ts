import { describe, expect, it } from "vitest";
import { activityText, refusalText, statusLine, type AiActivityRow } from "./view";

const row = (p: Partial<AiActivityRow>): AiActivityRow => ({
  id: 1, at: "2026-12-13T00:00:00Z", user_id: null, user_name: null, role_name: null, ai_app: "Claude", kind: "ai.tool_called",
  tool: "list_bookings", action: null, changed: false, result: "done", reason: null, record_type: null, record_id: null, link: null, ...p,
});

describe("AI connector words", () => {
  it("names every connected AI app once", () => {
    expect(statusLine([])).toBe("No AI connected");
    expect(statusLine([{ ai_app: "Claude" }, { ai_app: "ChatGPT" }, { ai_app: "Claude" }])).toBe("Connected: Claude, ChatGPT");
  });
  it("says every refusal in plain words, never an error code", () => {
    for (const r of ["tenant_off", "not_open", "plan", "role_off", "user_off", "inactive", "unknown_app", "rate_limited", "something_new"]) {
      const text = refusalText(r)!;
      expect(text).toMatch(/^[A-Z].*\.$/);
      expect(text).not.toMatch(/_/);
    }
    expect(refusalText(null)).toBeNull();
  });
  it("describes activity rows", () => {
    expect(activityText(row({ action: "Viewed today's bookings" }))).toBe("Viewed today's bookings");
    expect(activityText(row({ kind: "ai.connected" }))).toBe("Connected");
    expect(activityText(row({ kind: "ai.disconnected", reason: "tenant_off" }))).toContain("switched off");
    expect(activityText(row({ kind: "ai.refused", reason: "role_off" }))).toBe("Refused: Your role doesn't include AI assistant access. Ask whoever manages roles.");
    expect(activityText(row({ kind: "ai.refused", reason: "too_many_calls" }))).toBe("Refused: The AI app asked too often.");
  });
});
