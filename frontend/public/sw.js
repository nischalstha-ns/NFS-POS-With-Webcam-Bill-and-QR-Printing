// NFS-POS service worker — installable PWA shell for the counter screen.
//
// Architecture: the backend (database, billing) runs ONLY on the shop
// device. This worker caches the app shell so the installed app opens
// instantly and shows a clear offline screen instead of a browser error.
// It NEVER caches API data: /api/* is network-only (sales/stock/auth must
// always be live), and a failed API GET gets a synthetic 503 JSON so the
// UI can say "backend not connected" instead of failing mysteriously.
//
// Bump VERSION on every shell-affecting release; old caches are deleted on
// activate. The page prompts the user before activating a waiting worker.
const VERSION = "v2";
const SHELL_CACHE = `nfs-pos-shell-${VERSION}`;
const STATIC_CACHE = `nfs-pos-static-${VERSION}`;
const PAGE_CACHE = `nfs-pos-pages-${VERSION}`;
const KNOWN_CACHES = [SHELL_CACHE, STATIC_CACHE, PAGE_CACHE];

// App shell: enough to boot offline and explain the situation.
const PRECACHE = [
  "/offline.html",
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
  "/logo.png",
  "/logo.svg",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((c) => c.addAll(PRECACHE))
      .catch(() => {})
  );
  // No skipWaiting here: updates wait until the user accepts the prompt
  // (or all tabs close), so a checkout in progress is never yanked.
});

self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => !KNOWN_CACHES.includes(k)).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

function isStaticAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    /\.(?:js|css|woff2?|ttf|otf|png|jpg|jpeg|gif|svg|webp|ico)$/.test(url.pathname)
  );
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // API: network-only, never cached. Mutations pass through untouched;
  // failed GETs return a clear backend-unreachable JSON.
  if (url.pathname.startsWith("/api/") || url.pathname === "/mcp") {
    if (req.method !== "GET") return;
    e.respondWith(
      fetch(req).catch(
        () =>
          new Response(
            JSON.stringify({
              error: "Backend not connected — the shop device is unreachable. Check it is on and on the same Wi-Fi.",
              code: "BACKEND_UNREACHABLE",
            }),
            { status: 503, headers: { "Content-Type": "application/json" } }
          )
      )
    );
    return;
  }

  if (req.method !== "GET") return;

  // Navigations: network-first (fresh HTML/RSC), fall back to the last
  // cached copy of the page, then the offline screen.
  if (req.mode === "navigate") {
    e.respondWith(
      (async () => {
        try {
          const res = await fetch(req);
          if (res.ok) {
            const copy = res.clone();
            caches.open(PAGE_CACHE).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        } catch {
          const cached = await caches.match(req, { ignoreSearch: true });
          if (cached) return cached;
          const offline = await caches.match("/offline.html");
          return offline || Response.error();
        }
      })()
    );
    return;
  }

  // Hashed static assets + images/fonts: cache-first (immutable by URL),
  // populated at runtime so repeat loads are instant and offline-capable.
  if (isStaticAsset(url)) {
    e.respondWith(
      (async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        const res = await fetch(req);
        if (res.ok) {
          const copy = res.clone();
          caches.open(STATIC_CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })()
    );
    return;
  }

  // Everything else same-origin GET: stale-while-revalidate.
  e.respondWith(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      const cached = await cache.match(req);
      const network = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone()).catch(() => {});
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })()
  );
});
