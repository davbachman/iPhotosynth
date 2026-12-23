// Older versions registered this URL for offline use. Let any open scans
// finish with their original assets before retiring that registration.
// The browser version never registers a service worker.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const prefix = 'iphotosynth:' + new URL(self.registration.scope).pathname + ':'
      try {
        const names = await caches.keys()
        await Promise.all(names.filter((name) => name.startsWith(prefix)).map((name) => caches.delete(name)))
      } finally {
        await self.registration.unregister()
      }
    })(),
  )
})
