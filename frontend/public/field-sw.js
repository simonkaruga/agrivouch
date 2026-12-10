// Field app service worker (scope /field). Pages and built assets work offline; the rule cache is
// network-first with an offline fallback; every other API call goes to the network only, because
// records travel through the IndexedDB outbox, never through this cache.
const SHELL = 'agv-field-shell-v1'
const ASSETS = 'agv-field-assets-v1'
const DATA = 'agv-field-data-v1'

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/field', '/field.webmanifest', '/favicon.svg'])).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
  const keep = new Set([SHELL, ASSETS, DATA])
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => !keep.has(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})

const networkFirst = async (req, cacheName, fallbackUrl) => {
  try {
    const res = await fetch(req)
    if (res.ok) (await caches.open(cacheName)).put(fallbackUrl || req, res.clone())
    return res
  } catch {
    const hit = await caches.match(fallbackUrl || req)
    if (hit) return hit
    throw new Error('offline')
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (req.mode === 'navigate' && url.pathname.startsWith('/field')) {
    e.respondWith(networkFirst(req, SHELL, '/field'))
  } else if (url.pathname === '/api/compliance/field-cache') {
    e.respondWith(networkFirst(req, DATA))
  } else if (url.pathname.startsWith('/assets/') || url.pathname === '/favicon.svg') {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then(async (res) => {
      if (res.ok) (await caches.open(ASSETS)).put(req, res.clone())
      return res
    })))
  }
})
