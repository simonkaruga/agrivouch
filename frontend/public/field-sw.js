// Field app service worker (scope /field). Pages and built assets work offline. API calls always go
// to the network: the rule cache lives in IndexedDB, tagged with its organisation, and records travel
// through the IndexedDB outbox. (A worker-level copy ignored who is signed in and made a failed
// refresh look fresh, so v2 drops it and deletes the old data cache on activate.)
const SHELL = 'agv-field-shell-v2'
const ASSETS = 'agv-field-assets-v1'

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/field', '/field.webmanifest', '/favicon.svg'])).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
  const keep = new Set([SHELL, ASSETS])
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
  } else if (url.pathname.startsWith('/assets/') || url.pathname === '/favicon.svg') {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then(async (res) => {
      if (res.ok) (await caches.open(ASSETS)).put(req, res.clone())
      return res
    })))
  }
})
