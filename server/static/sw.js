// Q-notes phone site — makes it installable and keeps the app shell
// available offline. Notes themselves always come from the network (/api/*),
// and the page keeps its own last copy.
const CACHE = "lazy-notes-shell-v15";
const SHELL = ["/app", "/static/style.css", "/static/app.js", "/static/bg.js", "/static/bg.css", "/manifest.webmanifest", "/static/icon-192.png",
  "/shared/ai-chat.js", "/shared/ai-chat.css", "/shared/ai-format.js", "/shared/ai-chat-prompt.js", "/shared/ai-offline.js",
  "/shared/ai-jobs.js", "/shared/levels.js", "/shared/note-changes.js", "/shared/pdf-raw.js", "/shared/pdf-chapters.js", "/static/reader.js", "/lib/pdfjs/pdf.min.mjs", "/lib/pdfjs/pdf.worker.min.mjs"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && !k.startsWith("ln-docs")).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/")) return;   // notes: network only
  // Shell: network first (new versions show at once), cache when offline.
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request).then((m) => m || caches.match("/app"))));
});
