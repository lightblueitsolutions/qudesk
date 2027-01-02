import { describe, expect, it, vi } from "vitest";
import { withOneRetry } from "./retry";

const pause = vi.fn(async () => undefined);
const busy = (code: string) => ({ data: null, error: { code, message: "x" } });

describe("one automatic retry", () => {
  it("tries once more when two actions stood in each other's way", async () => {
    for (const code of ["40P01", "40001", "55P03"]) {
      const send = vi.fn().mockResolvedValueOnce(busy(code)).mockResolvedValueOnce({ data: 1, error: null });
      expect(await withOneRetry(send, pause)).toEqual({ data: 1, error: null });
      expect(send).toHaveBeenCalledTimes(2);
    }
  });
  it("tries only once more", async () => {
    const send = vi.fn().mockResolvedValue(busy("40P01"));
    expect((await withOneRetry(send, pause)).error?.code).toBe("40P01");
    expect(send).toHaveBeenCalledTimes(2);
  });
  it("never repeats a refusal or any other fault", async () => {
    for (const code of ["P0001", "57014", "PGRST301"]) {
      const send = vi.fn().mockResolvedValue(busy(code));
      await withOneRetry(send, pause);
      expect(send).toHaveBeenCalledTimes(1);
    }
  });
});
