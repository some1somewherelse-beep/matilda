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
      // The first install takes over at once. An update waits until the reader chooses Reload (or every tab closes),
      // so pages still running the old version keep their files.
      .then(() => (self.registration.active ? undefined : self.skipWaiting())),
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'skip-waiting') self.skipWaiting();
});

// Keep the newest previous version too: a tab still open on it can load its lazy parts (PDF import, AI, Word export).
const born = (k) => parseInt(k.slice('matilda-app-'.length), 36) || 0;
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => {
        const old = keys.filter((k) => k.startsWith('matilda-app-') && k !== APP).sort((a, b) => born(b) - born(a));
        return Promise.all(old.slice(1).map((k) => caches.delete(k)));
      })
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
  // Only a real copy of the app is saved as the app: never an error page, a redirect, a Wi-Fi sign-in page or another path.
  if (req.mode === 'navigate') {
    const scope = new URL(self.registration.scope);
    const isApp = url.pathname === scope.pathname || url.pathname === `${scope.pathname}index.html`;
    e.respondWith(
      fetch(req)
        .then((res) => {
          const html = (res.headers.get('content-type') || '').includes('text/html');
          if (isApp && res.ok && res.status === 200 && !res.redirected && res.type === 'basic' && html) {
            const copy = res.clone();
            caches.open(APP).then((c) => c.put('./', copy));
          }
          return res;
        })
        .catch(async () => {
          const opts = { ignoreSearch: true, ignoreVary: true };
          const mine = await caches.open(APP);
          return (await mine.match('./', opts)) || (await caches.match('./', opts)) || caches.match('index.html');
        }),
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
