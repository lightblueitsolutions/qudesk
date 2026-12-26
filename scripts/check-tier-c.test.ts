import { describe, expect, it } from "vitest";
import { cardIds, pullOf, unapproved } from "./check-tier-c.mjs";

const sha = "cc097546447c0293bf02b1ec7e7b9c584f2b78e1";
const other = "830d02d644ab4ff88e354894d3ec8aa00fde080e";
const pull = { number: 153, sha };
const line = (what: string) => `Some text.\n\nTC-P2M1-01 · Approved · 26 Dec 2026 · typed message · ${what}\n`;
const left = (text: string, p: { number?: number; sha?: string } = pull) => unapproved(["TC-P2M1-01"], text, p);

describe("an approval counts for one pull request at one version (D-0266)", () => {
  it("accepts the exact pull request and version", () => {
    expect(left(line(`pull request 153 at ${sha}`))).toEqual([]);
    expect(left(line(`pull request #153 at \`${sha}\``))).toEqual([]);
  });

  it("refuses another version, another pull request, a short id and an old line without either", () => {
    for (const what of [`pull request 153 at ${other}`, `pull request 15 at ${sha}`, `pull request 1530 at ${sha}`, `pull request 153 at ${sha.slice(0, 12)}`, "decision card"])
      expect(left(line(what)), what).toEqual(["TC-P2M1-01"]);
    expect(left(line(`pull request 153 at ${sha}`), { number: 153, sha: other })).toEqual(["TC-P2M1-01"]);
  });

  it("refuses everything when GitHub does not say which pull request it is", () => {
    expect(left(line(`pull request 153 at ${sha}`), pullOf({}))).toEqual(["TC-P2M1-01"]);
  });

  it("refuses a line that is not an approval, and one card for another", () => {
    const v = `pull request 153 at ${sha}`;
    for (const text of [`TC-P2M1-01 · Not approved · ${v}`, `TC-P2M1-01 · Pending (Approved later?) · ${v}`, `TC-P2M1-010 · Approved · ${v}`, `TC-P2M1-01 · Approved\n${v}`])
      expect(left(text), text).toEqual(["TC-P2M1-01"]);
  });

  it("reads the pull request from GitHub's event and the card ids from its description", () => {
    expect(pullOf({ pull_request: { number: 153, head: { sha } } })).toEqual(pull);
    expect(cardIds("Card TC-P2M1-01, again TC-P2M1-01 and TC-P2M2-01")).toEqual(["TC-P2M1-01", "TC-P2M2-01"]);
  });
});
