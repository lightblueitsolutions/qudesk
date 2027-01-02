import { describe, expect, it } from "vitest";
import { numbered } from "./submit";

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
  it("starts over with a number the form was given anew", () => {
    const save = numbered();
    save(form("one", "Spring Day"));
    expect(save(form("two", "Autumn Day"))).toBe("two");
  });
});
