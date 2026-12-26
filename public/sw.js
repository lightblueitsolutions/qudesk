/*
 * QuDesk front desk service worker (06 §5, D-0347). It lets a front desk open without
 * internet: it keeps one page, /offline-desk, and the built files that page needs. That page
 * holds no visitor and no organisation; it reads what the desk kept from the browser's own
 * store. No other page and no data is ever kept here.
 */
const CACHE = "qudesk-desk-v2";
const PAGE = "/offline-desk";
/** Pages of visitors, screens and prints are never replaced by the front desk. */
const NOT_OURS = /^\/(tv|print|api|b|q|connect-ai|invite)(\/|$)/;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    // The first version kept copies of counter pages: they go here. The voice a TV keeps stays (D-0401).
    for (const key of await caches.keys()) if (key.startsWith("qudesk-desk-") && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

/** Fetches the page and its files; the page is replaced only when all of them are here. */
async function keepPage() {
  const res = await fetch(PAGE, { cache: "no-store", credentials: "same-origin" });
  if (!res.ok || res.redirected) return;
  const cache = await caches.open(CACHE);
  const html = await res.clone().text();
  const files = new Set([...html.matchAll(/\/_next\/static\/[^"'\\\s)<>]+/g)].map((m) => new URL(m[0].replaceAll("&amp;", "&"), self.location.origin).href));
  await Promise.all([...files].map(async (f) => { if (!(await cache.match(f))) await cache.add(f); }));
  // Fonts and other files that a style sheet names.
  for (const f of [...files].filter((x) => new URL(x).pathname.endsWith(".css"))) {
    const css = await (await cache.match(f)).text();
    for (const m of css.matchAll(/url\(["']?([^"')]+)["']?\)/g)) {
      const u = new URL(m[1], f);
      if (u.origin !== self.location.origin || files.has(u.href)) continue;
      files.add(u.href);
      if (!(await cache.match(u.href))) await cache.add(u.href).catch(() => undefined);
    }
  }
  await cache.put(PAGE, res);
  for (const req of await cache.keys()) if (req.url !== new URL(PAGE, self.location.origin).href && !files.has(req.url)) await cache.delete(req);
}

self.addEventListener("message", (event) => {
  if (event.data === "keep-page") event.waitUntil(keepPage().catch(() => undefined));
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Built files never change under one name.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(caches.open(CACHE).then((c) => c.match(req)).then((hit) => hit ?? fetch(req)));
    return;
  }
  if (req.mode !== "navigate" || NOT_OURS.test(url.pathname)) return;
  event.respondWith((async () => {
    const page = await (await caches.open(CACHE)).match(PAGE);
    if (!page) return fetch(req);
    // A front desk page also counts as unreachable when nothing comes in 15 seconds, or when the site says it is in trouble.
    // `wait` is the link on the offline page of somebody who wants to wait longer.
    const desk = !url.searchParams.has("wait") && (url.pathname === "/" || url.pathname.startsWith("/w/") || url.pathname === PAGE);
    try {
      // Given up for real: a request left hanging would hold back the next one for the same page.
      const limit = new AbortController();
      const timer = desk ? setTimeout(() => limit.abort(), 15_000) : 0;
      const res = await (desk ? fetch(req, { signal: limit.signal }) : fetch(req));
      clearTimeout(timer);
      if (!desk || res.status < 500) return res;
    } catch {
      // Below.
    }
    return url.pathname === PAGE ? page : Response.redirect(PAGE, 302);
  })());
});
