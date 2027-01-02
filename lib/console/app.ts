import { randomBytes } from "node:crypto";
import { barePage, TROUBLE_TITLE, Unreachable } from "@/lib/server/trouble";
import { activityPage } from "./activity";
import { add, addPage } from "./add";
import { sha256 } from "./codes";
import { Refused, type Ctx, type Deps, type Me } from "./context";
import { sendNotices } from "./mails";
import { appChangePage, changeApp, changePassword, mePage, newCodes, resetAdmin } from "./me";
import { ACT_NAMES, organisationAct, organisationPage, supportView } from "./organisation";
import { organisationsPage } from "./organisations";
import { planPage, plansPage, savePlan } from "./plans";
import { go, headersFor, SESSION_COOKIE, sessionCookie, STEP_COOKIE } from "./respond";
import { setUpFinish, setUpOpen, setUpPage, setUpSave, setUpSignInPage } from "./set-up";
import { appCode, appPage, details, emailAgain, emailCode, emailPage, signInPage, signOut } from "./sign-in";

type Handler = (c: Ctx) => Promise<Response>;
/** Pages for somebody who is not signed in. Everything else needs a live session of a Product Admin (§24.5). */
const OPEN: [string, RegExp, Handler][] = [
  ["GET", /^\/sign-in$/, signInPage],
  ["POST", /^\/sign-in$/, details],
  ["GET", /^\/sign-in\/app$/, appPage],
  ["POST", /^\/sign-in\/app$/, appCode],
  ["GET", /^\/sign-in\/email$/, emailPage],
  ["POST", /^\/sign-in\/email$/, emailCode],
  ["POST", /^\/sign-in\/email\/again$/, emailAgain],
  ["POST", /^\/sign-out$/, signOut],
  ["GET", /^\/set-up$/, setUpPage],
  ["POST", /^\/set-up$/, setUpOpen],
  ["GET", /^\/set-up\/sign-in$/, setUpSignInPage],
  ["POST", /^\/set-up\/sign-in$/, setUpSave],
  ["POST", /^\/set-up\/saved$/, setUpFinish],
];
const INSIDE: [string, RegExp, Handler][] = [
  ["GET", /^\/$/, organisationsPage],
  ["GET", /^\/add$/, (c) => addPage(c)],
  ["POST", /^\/add$/, add],
  ["GET", /^\/o\/(\d{10})$/, (c) => organisationPage(c)],
  ["POST", /^\/o\/(\d{10})\/support$/, supportView],
  ["POST", new RegExp(`^/o/(\\d{10})/(${ACT_NAMES})$`), organisationAct],
  ["GET", /^\/plans$/, plansPage],
  ["GET", /^\/plans\/(new|[0-9a-f-]{36})$/, (c) => planPage(c)],
  ["POST", /^\/plans\/(new|[0-9a-f-]{36})$/, savePlan],
  ["GET", /^\/activity$/, activityPage],
  ["GET", /^\/me$/, (c) => mePage(c)],
  ["POST", /^\/me\/password$/, changePassword],
  ["GET", /^\/me\/app$/, (c) => appChangePage(c)],
  ["POST", /^\/me\/app$/, changeApp],
  ["POST", /^\/me\/codes$/, newCodes],
  ["POST", /^\/me\/reset$/, resetAdmin],
];

const find = (list: [string, RegExp, Handler][], method: string, path: string) => {
  for (const [m, re, run] of list) {
    const hit = m === method ? re.exec(path) : null;
    if (hit) return { run, params: hit.slice(1) };
  }
  return null;
};

export function plain(status: number, text: string): Response {
  const headers = headersFor("none");
  headers.set("Content-Type", "text/plain; charset=utf-8");
  return new Response(text, { status, headers });
}

/**
 * A form counts only when it was sent from the console's own page. The browser says so itself in
 * Sec-Fetch-Site; the Origin header is "null" here, because the console sends no referrer.
 */
export function ownForm(h: Headers): boolean {
  const site = h.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = h.get("origin");
  return !!origin && URL.canParse(origin) && new URL(origin).host === h.get("host");
}

const cookieOf = (request: Request, name: string): string | null => {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [k, v] = part.trim().split("=", 2);
    if (k === name && v && /^[A-Za-z0-9_-]{20,100}$/.test(v)) return v;
  }
  return null;
};

/** Every request to the console's address ends here. `path` is the address without the inner prefix. */
export async function answer(request: Request, path: string, deps: Deps): Promise<Response> {
  if (path === "/robots.txt") return plain(200, "User-agent: *\nDisallow: /\n"); // words-ok: the format of robots.txt
  const method = request.method === "HEAD" ? "GET" : request.method;
  const open = find(OPEN, method, path);
  const inside = find(INSIDE, method, path);
  if (method !== "GET" && method !== "POST") return plain(405, "Not allowed");
  // The pages of the organisations, their files and their API do not exist at this address.
  if (!open && !inside) return plain(404, "Not found");
  if (method === "POST" && !ownForm(request.headers)) return plain(403, "Not allowed");

  const from = {
    ip: (request.headers.get("x-forwarded-for") ?? request.headers.get("x-real-ip") ?? "").split(",")[0]!.trim().slice(0, 64),
    device: (request.headers.get("user-agent") ?? "").slice(0, 300),
  };
  const session = cookieOf(request, SESSION_COOKIE);
  const c: Ctx = {
    deps, method, path, params: (open ?? inside)?.params ?? [], query: new URL(request.url).searchParams, form: new FormData(),
    nonce: randomBytes(16).toString("base64"), session, step: cookieOf(request, STEP_COOKIE), me: null,
    rpc: (fn, args = {}) => deps.rpc(fn, args, from),
    as: (fn, args = {}) => deps.rpc(fn, { p_session_hash: sha256(session ?? ""), ...args }, from),
  };
  try {
    if (session) c.me = await c.rpc<Me | null>("console_session", { p_session_hash: sha256(session) });
    if (!open && !c.me) return go(c, session ? "/sign-in?done=ended" : "/sign-in", session ? [sessionCookie(null)] : []);
    if (method === "POST") {
      const form = await request.formData().catch(() => null);
      if (!form) return plain(400, "This form could not be read");
      c.form = form;
    }
    const response = await (open ?? inside)!.run(c);
    if (method === "POST") deps.later(() => sendNotices(deps));
    return response;
  } catch (e) {
    if (e instanceof Refused && e.code === "console_signed_out") return go(c, "/sign-in?done=ended", [sessionCookie(null)]);
    if (!(e instanceof Unreachable)) throw e;
    const headers = headersFor(c.nonce);
    headers.set("Content-Type", "text/html; charset=utf-8");
    headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
    return new Response(barePage({ title: TROUBLE_TITLE, text: method === "POST" ? "Your change may or may not be saved. Go back and look before you try again." : "Nothing was changed. Try again in a moment." }), { status: 503, headers });
  }
}
