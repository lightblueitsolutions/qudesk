/**
 * Sentry poll plan (D-0242). Pure: given the open production Sentry issues and the GitHub
 * issues labelled `sentry`, decide what to create, close, reopen or resolve. No I/O here,
 * so the rules are unit-tested; scripts/sentry/poll.ts does the calls.
 */

export type SentryIssue = {
  id: string;
  shortId: string; // e.g. QUDESK-12
  title: string; // already scrubbed by beforeSend (D-0153)
  culprit: string;
  level: string;
  count: string;
  userCount: number;
  firstSeen: string;
  lastSeen: string;
  permalink: string;
  status: string; // unresolved | resolved | ignored
};

export type GithubIssue = {
  number: number;
  title: string;
  state: "open" | "closed";
  closedAt: string | null;
};

export type Action =
  | { kind: "create"; sentry: SentryIssue }
  | { kind: "reopen"; github: GithubIssue; sentry: SentryIssue }
  | { kind: "resolve_in_sentry"; github: GithubIssue; shortId: string }
  | { kind: "check_and_close"; github: GithubIssue; shortId: string };

const MARKER = /^\[([A-Z0-9]+-[A-Z0-9]+)\]/;

/** The Sentry short ID a GitHub issue was raised for, from its title prefix. */
export function shortIdOf(title: string): string | null {
  return MARKER.exec(title)?.[1] ?? null;
}

export function planActions(unresolved: SentryIssue[], github: GithubIssue[]): Action[] {
  const byId = new Map<string, GithubIssue>();
  for (const g of github) {
    const id = shortIdOf(g.title);
    // Keep the newest GitHub issue per Sentry issue.
    if (id && (!byId.has(id) || byId.get(id)!.number < g.number)) byId.set(id, g);
  }
  const actions: Action[] = [];
  const seen = new Set<string>();
  for (const s of unresolved) {
    seen.add(s.shortId);
    const g = byId.get(s.shortId);
    if (!g) actions.push({ kind: "create", sentry: s });
    else if (g.state === "closed") {
      // Closed on GitHub but still unresolved in Sentry: an error after the close is a
      // regression (reopen); otherwise someone closed it as fixed (resolve in Sentry).
      if (g.closedAt && Date.parse(s.lastSeen) > Date.parse(g.closedAt)) actions.push({ kind: "reopen", github: g, sentry: s });
      else actions.push({ kind: "resolve_in_sentry", github: g, shortId: s.shortId });
    }
  }
  for (const [id, g] of byId) {
    if (g.state === "open" && !seen.has(id)) actions.push({ kind: "check_and_close", github: g, shortId: id });
  }
  return actions;
}

/** GitHub issue text. Only what the scrubbed Sentry issue already holds; no event data. */
export function issueTitle(s: SentryIssue): string {
  const t = `[${s.shortId}] ${s.title.replace(/\S*(\/|%2F)(invite|q|b)(\/|%2F)\S+/gi, "…")}`;
  return t.length > 200 ? `${t.slice(0, 197)}...` : t;
}

/** The parts of a Sentry event that say where the code broke. */
export type SentryEvent = {
  entries?: { type: string; data?: { values?: { type?: string | null; stacktrace?: { frames?: SentryFrame[] | null } | null }[] | null } }[];
  tags?: { key: string; value: string }[];
};
type SentryFrame = { filename?: string | null; function?: string | null; lineNo?: number | null; inApp?: boolean };

const MOST_FRAMES = 15;
/** Anyone can send an event, so only what a function name or a version can hold gets through. */
const name = (v: string | null | undefined, length: number) => (v ?? "").replace(/[^\w.$]/g, "").slice(0, length) || "unknown";
/**
 * A file of the product, or "page". An error in the page itself carries the page's address, which
 * can hold somebody's private link, and this text is public.
 */
const file = (v: string | null | undefined) => {
  const path = (v ?? "").split(/[?#]/)[0]!;
  const ours = /^https?:/.test(path) ? /^https?:\/\/[^/]+\/(_next\/static\/[\w./()[\]@-]+\.js)$/ : /^(?:[\w-]+:\/\/)?[./]*((?:app|components|lib|scripts|node_modules|_next)\/[\w./()[\]@-]+\.(?:[cm]?[jt]sx?))$/;
  return ours.exec(path)?.[1]?.slice(0, 160) ?? "page";
};
/** Where in the product: known words of an address stay, anything that could be a code goes. */
const where = (v: string) => v.split(/[?#]/)[0]!.split("/").map((p, i, all) =>
  /^(invite|q|b)$/.test(all[i - 1] ?? "") || /^(invite|q|b)$/.test(all[i - 2] ?? "") || /\d{3,}|[`|<>\n]/.test(p) || p.length > 40 ? (p && "…") : p).join("/").slice(0, 160) || "unknown";

/** The kind of error and the lines of code it came through, newest first. No message, no values. */
export function traceOf(event: SentryEvent): string[] {
  const values = event.entries?.find((e) => e.type === "exception")?.data?.values ?? [];
  const last = values.at(-1);
  const frames = last?.stacktrace?.frames ?? [];
  if (!last || frames.length === 0) return [];
  const own = frames.filter((f) => f.inApp);
  const release = event.tags?.find((t) => t.key === "release")?.value;
  return [
    `${name(last.type, 80)}${release ? ` (version ${name(release, 40)})` : ""}`,
    ...(own.length ? own : frames).slice(-MOST_FRAMES).reverse().map((f) => `  at ${name(f.function, 80)} (${file(f.filename)}:${Number(f.lineNo) || 0})`),
  ];
}

export function issueBody(s: SentryIssue, trace: string[] = []): string {
  return [
    `Raised by the Sentry poll (D-0242) for production error **${s.shortId}**.`,
    "",
    `| | |`,
    `| --- | --- |`,
    `| Where | \`${where(s.culprit ?? "")}\` |`,
    `| Level | ${s.level} |`,
    `| Events | ${s.count} |`,
    `| First seen (UTC) | ${s.firstSeen} |`,
    `| Last seen (UTC) | ${s.lastSeen} |`,
    "",
    ...(trace.length ? ["Where the code broke, newest first:", "", "```text", ...trace, "```", ""] : []),
    `Open in Sentry: ${s.permalink}`,
    "",
    "Close this issue when the fix is deployed: the next poll resolves it in Sentry. If the error comes back, the poll reopens it.",
    "",
    "_No names or phone numbers: Sentry events are scrubbed before they are sent (D-0153). Do not paste event details from Sentry into this issue._",
  ].join("\n");
}
