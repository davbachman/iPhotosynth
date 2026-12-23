// This is a build template. Only static files shipped with this version
// belong in Cache Storage. Never intercept photos, blob URLs or other apps.
const files = __INVENTORY__
const scope = new URL(self.registration.scope)
const prefix = 'iphotosynth:' + scope.pathname + ':'
const cacheName = prefix + '__VERSION__'
const inventory = new Map(
  Object.entries(files).map(([file, integrity]) => [new URL(file, scope).href, integrity]),
)
const entry = new URL('index.html', scope).href

async function populate(cache, urls) {
  // cache.addAll commits only if the entire set can be fetched. The digests
  // reject stale or mixed assets while GitHub Pages rolls out a new build.
  await cache.addAll(
    urls.map(
      (url) =>
        new Request(url, {
          cache: 'reload',
          integrity: inventory.get(url),
          credentials: 'same-origin',
        }),
    ),
  )
}
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => populate(cache, [...inventory.keys()])))
})

// Wait for the previous version's tabs to close before retiring their workers.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(
        names.filter((n) => n.startsWith(prefix) && n !== cacheName).map((n) => caches.delete(n)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('message', (event) => {
  if (event.data !== 'check-offline' || !event.ports[0]) return
  const port = event.ports[0]
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(cacheName)
        const saved = new Set((await cache.keys()).map((req) => req.url))
        const missing = [...inventory.keys()].filter((url) => !saved.has(url))
        if (missing.length) await populate(cache, missing)
        port.postMessage({ ready: true })
      } catch {
        port.postMessage({ ready: false })
      }
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== scope.origin) return
  // Icons may open with a query or hash. Only normalize our entry URL.
  url.hash = ''
  if (request.mode === 'navigate') url.search = ''
  const key = url.href === scope.href ? entry : url.href
  if (!inventory.has(key)) return
  event.respondWith(
    (async () => {
      const cached = await caches.match(key, { cacheName })
      return cached || fetch(request)
    })(),
  )
})
