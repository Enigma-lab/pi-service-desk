/* Nuqta Service Desk service worker — offline app shell.
   Rules:
   - /api/* is NEVER cached (orders, payments, identity, marketplace).
   - The Pi SDK (sdk.minepi.com) is NEVER cached; payments always use the
     live SDK from Pi.
   - Navigations are network-first, falling back to the cached shell, then
     the offline page.
   - Same-origin static assets are cache-first with background refresh. */
const VERSION = "nuqta-v8-2027-01-02";
const SHELL = [
  "/",
  "/index.html",
  "/privacy.html",
  "/terms.html",
  "/offline.html",
  "/manifest.webmanifest",
  "/assets/icon-192.png",
  "/assets/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return; // payments/orders POSTs: network only
  const url = new URL(req.url);

  // API: never cache, never serve from cache.
  if (url.origin === self.location.origin && url.pathname.startsWith("/api/")) {
    event.respondWith(fetch(req));
    return;
  }
  // Pi SDK and any cross-origin request: do NOT intercept. Let the browser
  // load sdk.minepi.com natively (HTTP cache, no opaque SW fetch), which
  // Pi Browser WebView can otherwise fail for the SDK script.
  if (url.origin !== self.location.origin) return;
  // Page navigations: network-first so users get fresh HTML when online.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((cache) => cache.put("/index.html", copy));
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(VERSION);
          return (await cache.match("/index.html")) ||
                 (await cache.match("/offline.html")) ||
                 Response.error();
        })
    );
    return;
  }
  // Same-origin static assets: cache-first, refresh in background.
  event.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
