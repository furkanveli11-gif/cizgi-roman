// Siteyi internetsiz de açar. Gemini istekleri buradan geçmez.
const CACHE = "cizgi-roman-4";
const FILES = [
  "./", "index.html", "rehber.html", "rehber.js", "style.css", "manifest.webmanifest", "ikon.png",
  "app.js", "books.js", "db.js", "draw.js", "gemini.js", "story.js", "rar-worker.js",
  "pdf.min.mjs", "pdf.worker.min.mjs", "pdf-lib.mjs", "jszip.mjs", "unrar.mjs", "unrar.wasm",
  "comic-relief-latin-700-normal.woff2", "comic-relief-latin-ext-700-normal.woff2",
  "barlow-latin-500-normal.woff2", "barlow-latin-ext-500-normal.woff2",
  "barlow-latin-700-normal.woff2", "barlow-latin-ext-700-normal.woff2",
  "barlow-condensed-latin-700-normal.woff2", "barlow-condensed-latin-ext-700-normal.woff2",
  "barlow-condensed-latin-800-italic.woff2", "barlow-condensed-latin-ext-800-italic.woff2",
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith("cizgi-roman-") && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Önce ağ (güncel dosya), ağ yoksa ya da yavaşsa kayıtlı kopya.
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(e.request, { ignoreSearch: true });
    // no-cache: tarayıcının sakladığı eski kopyaya güvenme, sunucuya sor
    const fresh = fetch(e.request, { cache: "no-cache" }).then(res => {
      if (res.ok) cache.put(url.origin + url.pathname, res.clone());
      return res;
    });
    if (!saved) return fresh;
    const slow = new Promise(resolve => setTimeout(resolve, 2500, saved));
    return Promise.race([fresh.catch(() => saved), slow]);
  })());
});
