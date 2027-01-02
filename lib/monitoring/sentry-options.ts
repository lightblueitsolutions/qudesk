/**
 * Error monitoring (LBIT v4.1 §1.5; D-0153). One set of options for the browser, server and
 * edge SDKs: errors only, a small trace sample, session replay off, and no personal data.
 *
 * - No request bodies, cookies, headers, query strings or user identity are collected.
 * - Every string left in an event (message, exception text, breadcrumb, tag, extra) is
 *   passed through `scrubText`, which masks phone numbers, email addresses and long digit runs.
 * - Shared LBIT names: SENTRY_DSN on the server, NEXT_PUBLIC_SENTRY_DSN in the browser. The server
 *   falls back to NEXT_PUBLIC_SENTRY_DSN, so it keeps reporting until SENTRY_DSN is set.
 * - Without either the SDK is off and nothing is sent.
 */
import type { ErrorEvent } from "@sentry/nextjs";

export const SENTRY_DSN = process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN || "";
export const TUNNEL_PATH = "/api/monitoring";

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// E.164 or national numbers with optional separators: 7 or more digits in a row once separators are ignored.
const PHONE = /\+?\d[\d\s().-]{5,}\d/g;

/** Masks email addresses and phone-like digit runs in free text. */
export function scrubText(s: string): string {
  return s.replace(EMAIL, "[email]").replace(PHONE, (m) => (m.replace(/\D/g, "").length >= 7 ? "[number]" : m));
}

function scrubValue(v: unknown, depth = 0): unknown {
  if (typeof v === "string") return scrubText(v);
  if (depth > 6 || v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((x) => scrubValue(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = /name|phone|mobile|email|contact|password|token|secret/i.test(k) ? "[filtered]" : scrubValue(x, depth + 1);
  return out;
}

/** Removes request data and identity, and masks personal data in what is left. */
export function scrubEvent<E extends ErrorEvent>(event: E): E {
  delete event.user;
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.query_string;
    if (event.request.url) event.request.url = event.request.url.split("?")[0];
  }
  if (event.message) event.message = scrubText(event.message);
  for (const ex of event.exception?.values ?? []) {
    if (ex.value) ex.value = scrubText(ex.value);
    for (const f of ex.stacktrace?.frames ?? []) delete f.vars;
  }
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.map((b) => ({
      ...b,
      message: b.message ? scrubText(b.message) : b.message,
      data: b.data ? (scrubValue(b.data) as Record<string, unknown>) : b.data,
    }));
  }
  if (event.extra) event.extra = scrubValue(event.extra) as Record<string, unknown>;
  if (event.contexts) event.contexts = scrubValue(event.contexts) as typeof event.contexts;
  if (event.tags) event.tags = scrubValue(event.tags) as typeof event.tags;
  return event;
}

/**
 * What the three browser families say when a visitor's connection dropped or the page was left in
 * the middle of a request. Not a fault of the product, so it is not reported (D-0267): whether the
 * site itself answers is watched every minute (D-0259). A failed file of the app has other words.
 */
export const DROPPED_CONNECTION = /^(TypeError: )?(Load failed|Failed to fetch|NetworkError when attempting to fetch resource\.?)( \([\w.:-]+\))?$/;

/** Options shared by every runtime. */
export const baseOptions = {
  dsn: SENTRY_DSN,
  enabled: SENTRY_DSN !== "",
  environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.VERCEL_ENV ?? process.env.NODE_ENV,
  release: process.env.NEXT_PUBLIC_COMMIT_SHA,
  ignoreErrors: [DROPPED_CONNECTION],
  tracesSampleRate: 0.05,
  sendDefaultPii: false,
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    databaseQueryData: false,
    stackFrameVariables: false,
  },
  beforeSend: (event: ErrorEvent) => scrubEvent(event),
  beforeBreadcrumb: (b: { category?: string }) => (b.category === "console" ? null : b),
};
