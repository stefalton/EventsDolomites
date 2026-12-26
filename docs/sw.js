// Service worker: l'app si apre anche senza rete con gli ultimi dati scaricati.
const CACHE = "eventi-v8";
const CORE = ["./", "index.html", "mapdata.json", "events.json", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n !== CACHE).map(n => caches.delete(n)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // font e link esterni: lascia fare al browser
  // Eventi e pagina: prima la rete (dati freschi), se manca la rete la copia salvata.
  // Mappa e icone: prima la copia salvata (cambiano raramente).
  const fresh = url.pathname.endsWith("events.json") || url.pathname.includes("/e/") || url.pathname.includes("fonti") || req.mode === "navigate" || url.pathname.endsWith("index.html");
  if (fresh) {
    e.respondWith(fetch(req).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(req, c)); } return r; })
      .catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match("index.html"))));
  } else {
    e.respondWith(caches.match(req).then(r => r || fetch(req).then(n => { if (n.ok) { const c = n.clone(); caches.open(CACHE).then(x => x.put(req, c)); } return n; })));
  }
});
