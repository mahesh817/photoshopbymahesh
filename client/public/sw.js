/* LumaAI service worker: offline app shell + cache-first static assets.
 * Photos never pass through here (they live in OPFS / IndexedDB). API calls
 * (/api/*) are network-only so AI requests are never cached. */
const VERSION = "luma-v2";
const APP_ROOT = self.registration.scope;
const appUrl = path => new URL(path, APP_ROOT).toString();
const SHELL = ["", "manifest.webmanifest", "icon.svg", "icon-192.png"].map(appUrl);

self.addEventListener("install", event => {
  event.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    // ML model weights / fonts from CDNs: cache-first so AI masks work offline after first use
    if (/huggingface|jsdelivr|fonts\.(googleapis|gstatic)/.test(url.hostname)) {
      event.respondWith(cacheFirst(req));
    }
    return;
  }
  const appPath = new URL(APP_ROOT).pathname;
  if (url.pathname.startsWith(`${appPath}api/`)) return;
  if (req.mode === "navigate") {
    // network-first for the HTML so deploys are picked up; fall back to cached shell
    event.respondWith(
      fetch(req)
        .then(res => {
          const copy = res.clone();
          caches.open(VERSION).then(c => c.put(appUrl(""), copy));
          return res;
        })
        .catch(() => caches.match(appUrl("")).then(r => r || Response.error()))
    );
    return;
  }
  if (/\.(js|css|woff2?|png|svg|jpg|webp|wasm|onnx|json|webmanifest)$/.test(url.pathname) || url.pathname.startsWith(`${appPath}assets/`) || url.pathname.startsWith(`${appPath}samples/`)) {
    event.respondWith(cacheFirst(req));
  }
});

async function cacheFirst(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && (res.type === "basic" || res.type === "cors")) cache.put(req, res.clone());
  return res;
}
