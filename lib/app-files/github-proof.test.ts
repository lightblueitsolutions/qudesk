import { generateKeyPairSync, sign, type JsonWebKey } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isAppFilesRun } from "./github-proof";

const NOW = Date.parse("2027-01-05T10:00:00Z");
const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
const keys = async () => [{ ...pair.publicKey.export({ format: "jwk" }), kid: "k1" } as JsonWebKey];
const good = {
  iss: "https://token.actions.githubusercontent.com", aud: "qudesk-app-files", repository: "lightblueitsolutions/qudesk", repository_id: "1483845171",
  ref: "refs/heads/main", workflow_ref: "lightblueitsolutions/qudesk/.github/workflows/app-files.yml@refs/heads/main", event_name: "push",
  nbf: NOW / 1000 - 10, exp: NOW / 1000 + 300,
};
const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const pass = (body: object = good, head: object = { alg: "RS256", kid: "k1" }, key = pair.privateKey) => {
  const text = `${enc(head)}.${enc(body)}`;
  return `Bearer ${text}.${sign("RSA-SHA256", Buffer.from(text), key).toString("base64url")}`;
};

describe("who may add files of the app", () => {
  it("the workflow App files on main", async () => {
    expect(await isAppFilesRun(pass(), NOW, keys)).toBe(true);
    expect(await isAppFilesRun(pass({ ...good, event_name: "workflow_dispatch" }), NOW, keys)).toBe(true);
  });

  it.each([
    ["another repository", { repository: "someone/qudesk" }],
    ["a repository that took over the name", { repository_id: "1" }],
    ["another branch", { ref: "refs/heads/release/m12" }],
    ["another workflow", { workflow_ref: "lightblueitsolutions/qudesk/.github/workflows/ci.yml@refs/heads/main" }],
    ["the same workflow as it is on another branch", { workflow_ref: "lightblueitsolutions/qudesk/.github/workflows/app-files.yml@refs/pull/1/merge" }],
    ["a pull request", { event_name: "pull_request" }],
    ["a pass for another service", { aud: "sts.amazonaws.com" }],
    ["another issuer", { iss: "https://example.com" }],
    ["an old pass", { exp: NOW / 1000 - 1 }],
    ["a pass for later", { nbf: NOW / 1000 + 600 }],
    ["a pass without an end", { exp: undefined }],
  ])("not %s", async (_, change) => {
    expect(await isAppFilesRun(pass({ ...good, ...change }), NOW, keys)).toBe(false);
  });

  it("says so when GitHub's keys cannot be read, and does not ask for them for a pass that is wrong anyway", async () => {
    const none = async () => { throw new Error("no answer"); };
    await expect(isAppFilesRun(pass(), NOW, none)).rejects.toThrow("no answer");
    expect(await isAppFilesRun(pass({ ...good, ref: "x" }), NOW, none)).toBe(false);
  });

  it("not a pass that GitHub did not sign", async () => {
    expect(await isAppFilesRun(pass(good, undefined, other.privateKey), NOW, keys)).toBe(false);
    expect(await isAppFilesRun(pass(good, { alg: "none", kid: "k1" }), NOW, keys)).toBe(false);
    expect(await isAppFilesRun(pass(good, { alg: "RS256", kid: "k2" }), NOW, keys)).toBe(false);
    const [h, , s] = pass().slice(7).split(".");
    expect(await isAppFilesRun(`Bearer ${h}.${enc({ ...good, exp: NOW })}.${s}`, NOW, keys)).toBe(false);
    for (const x of [null, "", "Bearer", "Bearer a.b", "Bearer a.b.c", "Basic x"]) expect(await isAppFilesRun(x, NOW, keys)).toBe(false);
  });
});
