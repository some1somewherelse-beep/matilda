// Matilda's service worker: keeps the app and its fonts available offline.
const VERSION = '__VERSION__';
const APP = `matilda-app-${VERSION}`;
const FONTS = 'matilda-fonts';
const PRECACHE = __ASSETS__;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(APP)
      .then((c) => c.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('matilda-app-') && k !== APP).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Books shared to Matilda from another app (Android share sheet): keep them for the page to import.
const SHARE = 'matilda-share';
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method === 'POST' && new URL(req.url).pathname.endsWith('/share')) {
    e.respondWith(
      (async () => {
        const form = await req.formData();
        const cache = await caches.open(SHARE);
        let n = 0;
        for (const f of form.getAll('book')) {
          if (typeof f === 'string') continue;
          await cache.put(`shared/${Date.now()}-${n++}`, new Response(f, { headers: { 'x-name': encodeURIComponent(f.name) } }));
        }
        const text = [form.get('title'), form.get('text')].filter(Boolean).join('\n\n');
        if (!n && text) await cache.put(`shared/${Date.now()}-text`, new Response(text, { headers: { 'x-name': encodeURIComponent('Shared text.txt') } }));
        return Response.redirect('./?shared=1', 303);
      })(),
    );
    return;
  }
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Google Fonts: keep whatever has been used, forever.
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(
      caches.open(FONTS).then(async (c) => {
        const hit = await c.match(req, { ignoreVary: true });
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') c.put(req, res.clone());
        return res;
      }),
    );
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Pages: try the network for the newest version, fall back to the saved app.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(APP).then((c) => c.put('./', copy));
          return res;
        })
        .catch(() => caches.match('./', { ignoreSearch: true, ignoreVary: true }).then((r) => r || caches.match('index.html'))),
    );
    return;
  }

  // Built files have hashed names, so a saved copy is always right.
  e.respondWith(
    caches.match(req, { ignoreSearch: true, ignoreVary: true }).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(APP).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
