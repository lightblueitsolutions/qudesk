import { describe, expect, it } from "vitest";
import { readPayload, sign, signPayload, unsign } from "./signed";

const S = "x".repeat(40);

describe("signed values", () => {
  it("round-trips and rejects tampering", async () => {
    const s = await sign("hello", S);
    expect(await unsign(s, S)).toBe("hello");
    expect(await unsign(s.replace(/^[^.]+/, Buffer.from("hellp").toString("base64url")), S)).toBeNull();
    expect(await unsign(s, "y".repeat(40))).toBeNull();
    expect(await unsign("garbage", S)).toBeNull();
  });

  it("expires payloads", async () => {
    expect(await readPayload<{ a: number }>(await signPayload({ a: 1 }, 60, S), S)).toMatchObject({ a: 1 });
    expect(await readPayload(await signPayload({ a: 1 }, -1, S), S)).toBeNull();
  });
});
