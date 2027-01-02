import { describe, expect, it } from "vitest";
import cases from "./names.json";
import { displayName, namesOf } from "./names";

describe("the display name (v8.1 §7.4, D-0464)", () => {
  it.each(cases)("$why", ({ user, shown }) => { expect(displayName(user)).toBe(shown); });
});

describe("first and last name of someone from before", () => {
  it("offers the first word and the rest, to be put right in the form", () => {
    expect(namesOf({ full_name: "Divya  Menon Nair", first_name: null, last_name: null })).toEqual({ first: "Divya", last: "Menon Nair", preferred: "" });
    expect(namesOf({ full_name: "Reception", first_name: null, last_name: null })).toEqual({ first: "Reception", last: "", preferred: "" });
    expect(namesOf({ full_name: "Anna Maria Roy", first_name: "Anna Maria", last_name: "Roy" })).toEqual({ first: "Anna Maria", last: "Roy", preferred: "" });
  });
  it("a save without a change shows the same name: initials stay with the first name, and a short first word is not suddenly what colleagues read", () => {
    for (const [full, first, last, preferred] of [["K. V. Arun", "K. V. Arun", "", "Arun"], ["K V Arun Das", "K V Arun", "Das", "Arun"], ["A. B.", "A. B.", "", ""], ["Om Prakash", "Om", "Prakash", "Prakash"], ["Jo Li", "Jo", "Li", "Jo Li"]] as const) {
      const n = namesOf({ full_name: full });
      expect(n).toEqual({ first, last, preferred });
      if (preferred) expect(displayName({ full_name: full, first_name: n.first, preferred_name: n.preferred })).toBe(displayName({ full_name: full }));
    }
  });
});
