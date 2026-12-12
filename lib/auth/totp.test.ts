import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, hotp, newTotpSecret, otpauthUri, verifyTotp } from "./totp";

// RFC 6238 appendix B, SHA-1 seed "12345678901234567890".
const SEED = base32Encode(Buffer.from("12345678901234567890"));

describe("TOTP (D-0198)", () => {
  it("matches the RFC 6238 test vectors (last 6 digits)", () => {
    expect(hotp(SEED, Math.floor(59 / 30))).toBe("287082");
    expect(hotp(SEED, Math.floor(1111111109 / 30))).toBe("081804");
    expect(hotp(SEED, Math.floor(1234567890 / 30))).toBe("005924");
    expect(hotp(SEED, Math.floor(2000000000 / 30))).toBe("279037");
  });
  it("round-trips base32 and makes 32-character secrets", () => {
    expect(base32Decode(SEED).toString()).toBe("12345678901234567890");
    expect(newTotpSecret()).toMatch(/^[A-Z2-7]{32}$/);
  });
  it("accepts the step before and after, and refuses a used step", () => {
    const now = 1_700_000_000_000;
    const step = Math.floor(now / 30000);
    expect(verifyTotp(SEED, hotp(SEED, step), now)).toBe(step);
    expect(verifyTotp(SEED, hotp(SEED, step - 1), now)).toBe(step - 1);
    expect(verifyTotp(SEED, hotp(SEED, step + 1), now)).toBe(step + 1);
    expect(verifyTotp(SEED, hotp(SEED, step - 2), now)).toBeNull();
    expect(verifyTotp(SEED, hotp(SEED, step), now, step)).toBeNull();
    expect(verifyTotp(SEED, "12345", now)).toBeNull();
  });
  it("builds the otpauth link", () => {
    expect(otpauthUri("ABCD", "arjun")).toBe("otpauth://totp/QuDesk%3Aarjun?secret=ABCD&issuer=QuDesk&algorithm=SHA1&digits=6&period=30");
  });
});
