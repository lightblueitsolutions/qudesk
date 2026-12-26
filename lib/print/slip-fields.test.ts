import { expect, it } from "vitest";
import { slipFieldsOf } from "./slip-fields";

it("prints every line of the slip until one is switched off", () => {
  const all = { pipeline: true, name: true, received: true, ready: true };
  for (const v of ["all_fields_on", null, undefined, [], 7, {}, { name: "no" }]) expect(slipFieldsOf(v)).toEqual(all);
  expect(slipFieldsOf({ name: false, other: false })).toEqual({ ...all, name: false });
});
