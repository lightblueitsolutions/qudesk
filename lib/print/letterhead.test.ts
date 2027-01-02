import { describe, expect, it } from "vitest";
import { changedParts, LETTERHEAD, letterheadFrom, letterheadOf } from "./letterhead";

describe("what a letterhead form sends", () => {
  it("is only what was changed in it, so that the rest goes on following the organisation", () => {
    const was = letterheadOf({ head_email: true, foot_lines: ["Open every day"] });
    expect(changedParts(was, was)).toEqual({});
    expect(changedParts({ ...was, head_phone: false, foot_lines: ["Closed on Friday"] }, was)).toEqual({ head_phone: false, foot_lines: ["Closed on Friday"] });
    expect(changedParts({ ...was, foot_lines: [] }, was), "a line taken away is a change too").toEqual({ foot_lines: [] });
  });
  it("reads a form that shows the letterhead as it stands as no change", () => {
    const f = new FormData();
    for (const [k, v] of Object.entries(LETTERHEAD)) if (v === true) f.set(k, "on");
    f.set("logo_position", LETTERHEAD.logo_position);
    f.set("head_lines", "\r\n"); f.set("foot_lines", "");
    expect(changedParts(letterheadFrom(f), JSON.parse(JSON.stringify(LETTERHEAD)))).toEqual({});
  });
});
