import { describe, expect, it } from "vitest";
import { isNewBuild, tvMayReload, TV_QUIET_MS } from "./update";

describe("isNewBuild", () => {
  it("is false for the same commit", () => expect(isNewBuild("abc", "abc")).toBe(false));
  it("is true when the live commit differs", () => expect(isNewBuild("abc", "def")).toBe(true));
  it("never fires for a local build or a missing answer", () => {
    expect(isNewBuild("local", "def")).toBe(false);
    expect(isNewBuild("abc", "local")).toBe(false);
    expect(isNewBuild("abc", undefined)).toBe(false);
    expect(isNewBuild("", "def")).toBe(false);
  });
});

describe("tvMayReload", () => {
  const quiet = { stale: true, online: true, speaking: false, flashing: false, lastCallAt: null, now: 100_000, soundNeedsTap: false };
  it("reloads a quiet, stale TV", () => expect(tvMayReload(quiet)).toBe(true));
  it("waits while not stale, offline, speaking, flashing or needing a tap", () => {
    expect(tvMayReload({ ...quiet, stale: false })).toBe(false);
    expect(tvMayReload({ ...quiet, online: false })).toBe(false);
    expect(tvMayReload({ ...quiet, speaking: true })).toBe(false);
    expect(tvMayReload({ ...quiet, flashing: true })).toBe(false);
    expect(tvMayReload({ ...quiet, soundNeedsTap: true })).toBe(false);
  });
  it("waits until the last call is old enough", () => {
    expect(tvMayReload({ ...quiet, lastCallAt: quiet.now - TV_QUIET_MS + 1 })).toBe(false);
    expect(tvMayReload({ ...quiet, lastCallAt: quiet.now - TV_QUIET_MS })).toBe(true);
  });
});
