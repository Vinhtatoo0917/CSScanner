const CACHE_NAME = 'csscanner-pwa-v3.3.0'

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return

  const url = new URL(req.url)
  // Never cache version.json so update checks always hit the live server
  if (url.pathname.endsWith('/version.json') || url.pathname.endsWith('version.json')) {
    event.respondWith(fetch(req, { cache: 'no-store' }))
    return
  }

  // Network-first with no-cache for HTML navigations so new versions appear immediately
  const fetchOptions = req.mode === 'navigate' ? { cache: 'no-cache' } : undefined

  event.respondWith(
    fetch(req, fetchOptions)
      .then((res) => {
        if (res && res.status === 200 && (res.type === 'basic' || res.type === 'cors')) {
          const clone = res.clone()
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {})
        }
        return res
      })
      .catch(() => caches.match(req))
  )
})
