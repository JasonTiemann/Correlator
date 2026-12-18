/* Correlator service worker.
 *
 * Caches only Correlator's own static files so the app shell opens offline and
 * starts fast. It never touches cross-origin requests, so Google sign-in,
 * Sheets, Drive and Health traffic (and your data) always go straight to the
 * network and are never stored by the browser cache.
 *
 * The build replaces the two placeholders below: BUILD_ID makes every release a
 * new cache (old ones are deleted on activate), and PRECACHE lists the built
 * files so the very first visit is already fully available offline.
 */
const BUILD_ID = '__BUILD_ID__'
const PRECACHE = [/*__PRECACHE__*/]
const CACHE = `correlator-${BUILD_ID}`

const scopeUrl = (path) => new URL(path, self.registration.scope).href
const SHELL = () => scopeUrl('index.html')

self.addEventListener('install', (event) => {
  // No skipWaiting here: the page decides when to switch (see "Update available").
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE.map(scopeUrl))),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(
        names.filter((n) => n.startsWith('correlator-') && n !== CACHE).map((n) => caches.delete(n)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) return client.focus()
      }
      return self.clients.openWindow(self.registration.scope)
    }),
  )
})

/** Page loads: prefer fresh HTML, fall back to the cached shell when offline/slow. */
async function navigate(request) {
  const cache = await caches.open(CACHE)
  try {
    const network = fetch(request)
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('slow')), 4000))
    const response = await Promise.race([network, timeout])
    if (response.ok) cache.put(SHELL(), response.clone())
    return response
  } catch {
    return (await cache.match(SHELL())) || Response.error()
  }
}

/** Static files: serve from cache, fill the cache on a miss. */
async function cacheFirst(request) {
  const cache = await caches.open(CACHE)
  const hit = await cache.match(request)
  if (hit) return hit
  const response = await fetch(request)
  if (response.ok) cache.put(request, response.clone())
  return response
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return // Google APIs etc.: never intercepted
  // Server sign-in endpoints must always reach the network (they redirect and set cookies).
  if (url.pathname.startsWith(new URL('api/', self.registration.scope).pathname)) return
  if (url.pathname.startsWith('/api/')) return

  if (request.mode === 'navigate') {
    event.respondWith(navigate(request))
  } else {
    event.respondWith(cacheFirst(request))
  }
})
