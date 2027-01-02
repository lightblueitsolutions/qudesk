import { describe, expect, it } from "vitest";
import { middleSquare, squarePhoto } from "./photo";

describe("the profile photo on the device", () => {
  it("keeps the middle square", () => {
    expect(middleSquare(400, 300)).toEqual({ x: 50, y: 0, side: 300 });
    expect(middleSquare(301, 900)).toEqual({ x: 0, y: 299, side: 301 });
  });
  it("refuses another kind of file and one over 2 MB before reading it", async () => {
    expect(await squarePhoto(new File(["x"], "a.svg", { type: "image/svg+xml" }))).toEqual({ fault: "invalid_photo" });
    expect(await squarePhoto(new File([new Uint8Array(2 * 1024 * 1024 + 1)], "a.jpg", { type: "image/jpeg" }))).toEqual({ fault: "photo_too_large" });
  });
});
