import { describe, expect, it } from "vitest";
import type { ActionState } from "@/lib/admin/actions";
import { numbered, orLineLost, orLineLostAdding } from "./submit";

/** One number per thing somebody saves (D-0484): the server answers a number it knows with what it did the first time. */
describe("the number of a save", () => {
  const form = (cid: string, name: string, days: string[] = []) => { const f = new FormData(); f.set("cid", cid); f.set("name", name); days.forEach((d) => f.append("day", d)); return f; };
  it("stays for a second press of the same form, so nothing is done twice", () => {
    const save = numbered();
    const first = form("one", "Spring Day"), again = form("one", "Spring Day");
    expect([save(first), save(again)]).toEqual(["one", "one"]);
    expect(again.get("cid")).toBe("one");
  });
  it("is a new one once the form was changed, or the change would be dropped and called saved", () => {
    const save = numbered();
    save(form("one", "Spring Day", ["1"]));
    const changed = form("one", "Spring Days", ["1"]);
    const n = save(changed);
    expect(n).not.toBe("one");
    expect(changed.get("cid")).toBe(n);
    expect(save(form(n, "Spring Days", ["1"])), "pressed again without a change").toBe(n);
    expect(save(form(n, "Spring Days", ["1", "2"]))).not.toBe(n);
  });
  it("is not changed by the numbers of other parts of the form", () => {
    const save = numbered();
    const f = form("one", "Anna"), g = form("one", "Anna");
    f.set("cid_rename", "r1"); g.set("cid_rename", "r2");
    expect([save(f), save(g)]).toEqual(["one", "one"]);
  });
  it("starts over with a number the form was given anew", () => {
    const save = numbered();
    save(form("one", "Spring Day"));
    expect(save(form("two", "Autumn Day"))).toBe("two");
  });
});

describe("a lost line", () => {
  const lost: (prev: ActionState, f: FormData) => Promise<ActionState> = async () => { throw new Error("fetch failed"); };
  it("is said in the form instead of taking the page away, and keeps what it is told to keep", async () => {
    expect(await orLineLost(lost, (was) => ({ note: was.note }))({ note: "kept" }, new FormData())).toEqual({ note: "kept", error: expect.stringMatching(/^The connection was lost/) });
  });
  it("says where to look when a new record may be there already, and not for a change", async () => {
    const change = new FormData(); change.set("id", "x");
    expect((await orLineLostAdding(lost)({}, new FormData())).error).toMatch(/it may be saved already/);
    expect((await orLineLostAdding(lost)({}, change)).error).not.toMatch(/saved already/);
  });
});
