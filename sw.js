/* Service worker del portal: guarda una copia de la app para que arranque sin
   conexión. Primero responde con lo guardado y, por detrás, se trae lo nuevo:
   los cambios se ven la siguiente vez que abras la app.
   El Organizador (apps/organizador/) tiene su propio service worker. */
const VERSION = "vida-7";
const BASICO = [
  "./", "index.html", "manifest.webmanifest", "diseno/base.css",
  "iconos/icono-180.png", "iconos/icono-192.png", "iconos/icono-512.png",
  "apps/comun.js", "apps/recetas/index.html", "apps/mente/index.html",
  "apps/entreno/index.html", "apps/global/index.html", "apps/vida/index.html",
  "apps/agenda/index.html",
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(BASICO)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.pathname.includes("/api/") || url.pathname.endsWith(".apk")) return;
  if (url.origin !== location.origin && !/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) return;
  e.respondWith(caches.open(VERSION).then(async c => {
    const guardado = await c.match(e.request, { ignoreSearch: url.origin === location.origin });
    const red = fetch(e.request).then(r => { if (r.ok || r.type === "opaque") c.put(e.request, r.clone()); return r; }).catch(() => null);
    if (guardado) { e.waitUntil(red); return guardado; }
    const r = await red;
    return r || (e.request.mode === "navigate" ? c.match("index.html") : Response.error());
  }));
});
