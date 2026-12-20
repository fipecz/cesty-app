/* sw.js – service worker aplikace Cesty: aplikace funguje i bez připojení.
 * Ukládá soubory aplikace, knihovnu Leaflet a prohlížené mapové dlaždice (max. TILE_MAX). Data cest jsou v IndexedDB (store.js).
 * Při změně kteréhokoli souboru aplikace zvyš VERSION. */
const VERSION = "cesty-2026-12-20-c";
const TILES = "cesty-tiles", TILE_MAX = 3000;
const SHELL = ["./", "index.html", "app.css", "app.js", "trip.js", "store.js", "config.js", "manifest.webmanifest", "baleni_sablona.json",
  "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png"];
const LIBS = ["https://unpkg.com/leaflet@1.9.4/dist/leaflet.css", "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"];
const DEV = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(self.location.hostname);
const shellPaths = new Set(SHELL.map(p => new URL(p, self.registration.scope).pathname));

self.addEventListener("install", e => e.waitUntil(caches.open(VERSION).then(async c => {
  await c.addAll(SHELL);
  for(const u of LIBS) try{ await c.add(new Request(u, {mode: "cors"})); }catch(err){}
})));
self.addEventListener("activate", e => e.waitUntil((async () => {
  for(const k of await caches.keys()) if(k.startsWith("cesty-") && k !== VERSION && k !== TILES) await caches.delete(k);   // jen staré verze aplikace
  await self.clients.claim();
})()));
self.addEventListener("message", e => { if(e.data === "skipWaiting") self.skipWaiting(); });

async function tile(req){
  const c = await caches.open(TILES), hit = await c.match(req);
  if(hit) return hit;
  const r = await fetch(req);
  if(r.ok || r.type === "opaque"){
    await c.put(req, r.clone());
    const keys = await c.keys(); if(keys.length > TILE_MAX) for(const k of keys.slice(0, keys.length - TILE_MAX)) await c.delete(k);   // jen cache dlaždic
  }
  return r;
}

self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if(req.method !== "GET") return;
  if(url.hostname === "tile.openstreetmap.org" || (url.hostname === "api.mapy.com" && url.pathname.includes("/maptiles/"))){ e.respondWith(tile(req)); return; }
  if(LIBS.includes(req.url)){ e.respondWith(caches.match(req).then(r => r || fetch(req))); return; }
  if(url.origin !== self.location.origin || !shellPaths.has(url.pathname)) return;   // data cest, Google → síť
  if(DEV){ e.respondWith(fetch(req).catch(() => caches.match(req, {ignoreSearch: true}))); return; }
  e.respondWith(caches.match(req, {ignoreSearch: true}).then(r => r || fetch(req)));
});
