import { describe, expect, it } from "vitest";
import cases from "./names.json";
import { displayName, namesOf } from "./names";

describe("the display name (v8.1 §7.4, D-0464)", () => {
  it.each(cases)("$why", ({ user, shown }) => { expect(displayName(user)).toBe(shown); });
});

describe("first and last name of someone from before", () => {
  it("offers the first word and the rest, to be put right in the form", () => {
    expect(namesOf({ full_name: "Divya  Menon Nair", first_name: null, last_name: null })).toEqual({ first: "Divya", last: "Menon Nair" });
    expect(namesOf({ full_name: "Reception", first_name: null, last_name: null })).toEqual({ first: "Reception", last: "" });
    expect(namesOf({ full_name: "Anna Maria Roy", first_name: "Anna Maria", last_name: "Roy" })).toEqual({ first: "Anna Maria", last: "Roy" });
  });
});
