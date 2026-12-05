/*
 * QuDesk front desk service worker (06 §5). It keeps the front desk working through a
 * short internet outage: built assets are cached as they load, and the last good copy of
 * each counter page is kept so the desk can reopen it offline. Nothing else is cached:
 * every other page and every data request goes to the network.
 */
const CACHE = "qudesk-desk-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Built assets never change under one name: cache first.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/brand/")) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    })());
    return;
  }

  // Counter pages: network first, the last good copy when offline.
  if (req.mode === "navigate" && url.pathname.startsWith("/w/")) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await fetch(req);
        if (res.ok && res.type === "basic") cache.put(url.pathname, res.clone());
        return res;
      } catch {
        const hit = await cache.match(url.pathname);
        if (hit) return hit;
        throw new Error("offline");
      }
    })());
  }
});
