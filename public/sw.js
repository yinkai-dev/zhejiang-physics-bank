const CACHE_NAME = 'zpb-runtime-v1';
const CACHE_PREFIX = 'zpb-';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function isImmutableAsset(rel, url) {
  if (rel.startsWith('assets/') || rel.startsWith('client/') || rel.startsWith('images/') || rel.startsWith('vendor/mathjax/')) {
    return true;
  }
  return rel.startsWith('data/papers/') && url.searchParams.has('v');
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const scopePath = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(scopePath)) return;
  const rel = url.pathname.slice(scopePath.length);

  if (req.mode === 'navigate') {
    event.respondWith(
      caches.open(CACHE_NAME).then(async cache => {
        try {
          const res = await fetch(req);
          if (res && res.ok) {
            cache.put(req, res.clone());
          }
          return res;
        } catch (err) {
          const fallback = (await cache.match(req, { ignoreSearch: true })) || (await cache.match(scopePath + 'index.html'));
          if (fallback) return fallback;
          throw err;
        }
      }),
    );
    return;
  }

  if (isImmutableAsset(rel, url)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async cache => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res && res.ok) {
          cache.put(req, res.clone());
        }
        return res;
      }),
    );
  }
});

self.addEventListener('message', event => {
  const data = event.data;
  if (!data || data.type !== 'prune' || !Array.isArray(data.keep)) return;
  const keepSet = new Set(data.keep);
  const scopePath = new URL(self.registration.scope).pathname;

  event.waitUntil(
    caches.open(CACHE_NAME).then(async cache => {
      const keys = await cache.keys();
      await Promise.all(
        keys.map(req => {
          const u = new URL(req.url);
          if (u.origin !== self.location.origin || !u.pathname.startsWith(scopePath)) return null;
          const rel = u.pathname.slice(scopePath.length);
          if ((rel.startsWith('client/') || rel.startsWith('data/papers/')) && !keepSet.has(req.url)) {
            return cache.delete(req);
          }
          return null;
        }),
      );
    }),
  );
});
