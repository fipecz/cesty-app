/* sw.js – service worker aplikace Cesty: aplikace funguje i bez připojení.
 * Ukládá soubory aplikace, knihovnu Leaflet a prohlížené mapové dlaždice (max. TILE_MAX). Data cest jsou v IndexedDB (store.js).
 * Při změně kteréhokoli souboru aplikace zvyš VERSION. */
const VERSION = "cesty-2026-12-21-c";
const TILES = "cesty-tiles", TILE_MAX = 3000, FOTO = "cesty-foto", FOTO_MAX = 400, OCR = "cesty-ocr-1";   // OCR: čtečka screenshotů (asi 6 MB), uloží se až při prvním použití
const SHELL = ["./", "index.html", "app.css", "app.js", "trip.js", "store.js", "edit.js", "vydaje.js", "tisk.js", "config.js", "manifest.webmanifest", "baleni_sablona.json",
  "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png",
  "lib/leaflet/leaflet.js", "lib/leaflet/leaflet.css", "lib/leaflet/images/layers.png", "lib/leaflet/images/layers-2x.png", "lib/leaflet/images/marker-icon.png"];
const DEV = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(self.location.hostname);
const shellPaths = new Set(SHELL.map(p => new URL(p, self.registration.scope).pathname));

self.addEventListener("install", e => e.waitUntil(caches.open(VERSION).then(async c => {
  await c.addAll(SHELL.map(u => new Request(u, {cache: "reload"})));   // vždy čerstvé soubory, ne z mezipaměti prohlížeče
  await self.skipWaiting();                                             // nová verze se zapne hned, nečeká na úplné zavření aplikace
})));
self.addEventListener("activate", e => e.waitUntil((async () => {
  for(const k of await caches.keys()) if(k.startsWith("cesty-") && k !== VERSION && k !== TILES && k !== FOTO && k !== OCR) await caches.delete(k);   // jen staré verze aplikace
  await self.clients.claim();
})()));
self.addEventListener("message", e => { if(e.data === "skipWaiting") self.skipWaiting(); });

async function tile(req, store = TILES, max = TILE_MAX){
  const c = await caches.open(store), hit = await c.match(req);
  if(hit) return hit;
  const r = await fetch(req);
  if(r.ok || r.type === "opaque"){
    await c.put(req, r.clone());
    const keys = await c.keys(); if(keys.length > max) for(const k of keys.slice(0, keys.length - max)) await c.delete(k);   // jen cache dlaždic
  }
  return r;
}

self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if(req.method !== "GET") return;
  if(url.hostname === "tile.openstreetmap.org" || (url.hostname === "api.mapy.com" && url.pathname.includes("/maptiles/"))){ e.respondWith(tile(req)); return; }
  if(/^(upload|thumb)\.wikimedia\.org$/.test(url.hostname) && req.mode === "cors"){ e.respondWith(tile(req, FOTO, FOTO_MAX)); return; }
  if(url.origin === self.location.origin && url.pathname.includes("/lib/tess/")){ e.respondWith(tile(req, OCR, 20)); return; }
  if(url.origin !== self.location.origin || !shellPaths.has(url.pathname)) return;   // data cest, Google → síť
  if(DEV){ e.respondWith(fetch(req).catch(() => caches.match(req, {ignoreSearch: true}))); return; }
  e.respondWith(caches.match(req, {ignoreSearch: true}).then(r => r || fetch(req)));
});
