import { createPublicKey, verify, type JsonWebKey } from "node:crypto";

/**
 * Who asks (D-0402): GitHub signs a short-lived pass for each run of a workflow and writes in it
 * which repository, branch and workflow file it is. Only "App files" on `main` of this
 * repository may add files of the app. So no key has to be kept in GitHub for it.
 */
export const GITHUB = "https://token.actions.githubusercontent.com";
export const AUDIENCE = "qudesk-app-files";
const WANTED = {
  iss: GITHUB,
  aud: AUDIENCE,
  repository: "lightblueitsolutions/qudesk",
  repository_id: "1483845171",
  ref: "refs/heads/main",
  workflow_ref: "lightblueitsolutions/qudesk/.github/workflows/app-files.yml@refs/heads/main",
};
/** A run on `main` starts by a merge or by hand. */
const EVENTS = ["push", "workflow_dispatch"];
const CLOCK_SLACK_S = 60;

type Part = Record<string, unknown>;
const json = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString("utf8")) as Part;

/** Throws only when GitHub's keys could not be read: then nobody knows, and the run asks again. */
export async function isAppFilesRun(authorization: string | null, now: number, keys: () => Promise<JsonWebKey[]>): Promise<boolean> {
  let isSigned: (known: JsonWebKey[]) => boolean;
  try {
    const [head, body, sign, ...rest] = /^Bearer (\S+)$/.exec(authorization ?? "")![1]!.split(".");
    if (!head || !body || !sign || rest.length) return false;
    const h = json(head);
    const b = json(body);
    if (h.alg !== "RS256" || typeof h.kid !== "string") return false;
    if (Object.entries(WANTED).some(([k, v]) => b[k] !== v) || !EVENTS.includes(String(b.event_name))) return false;
    const s = now / 1000;
    if (typeof b.exp !== "number" || typeof b.nbf !== "number" || b.exp < s || b.nbf > s + CLOCK_SLACK_S) return false;
    isSigned = (known) => {
      const key = known.find((k) => k.kid === h.kid && k.kty === "RSA");
      return !!key && verify("RSA-SHA256", Buffer.from(`${head}.${body}`), createPublicKey({ key, format: "jwk" }), Buffer.from(sign, "base64url"));
    };
  } catch {
    return false;
  }
  return isSigned(await keys());
}

export async function githubKeys(): Promise<JsonWebKey[]> {
  const r = await fetch(`${GITHUB}/.well-known/jwks`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error("keys");
  return ((await r.json()) as { keys: JsonWebKey[] }).keys;
}
