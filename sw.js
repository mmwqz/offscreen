const prefix = 'offscreen-' + self.registration.scope + '-'
const version = prefix + '0.3.2'
const files = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './geometry.js',
  './room.js',
  './reflection.js',
  './tracking.js',
  './manifest.webmanifest',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  './vendor/face-api.esm.js',
  './vendor/tiny_face_detector_model.bin',
  './vendor/tiny_face_detector_model-weights_manifest.json',
  './vendor/face_landmark_68_tiny_model.bin',
  './vendor/face_landmark_68_tiny_model-weights_manifest.json',
  './vendor/face.task',
  './vendor/vision_bundle.mjs',
  './vendor/three.module.min.js',
  './vendor/three.core.min.js',
  './vendor/vision_wasm_internal.js',
  './vendor/vision_wasm_internal.wasm',
  './vendor/vision_wasm_nosimd_internal.js',
  './vendor/vision_wasm_nosimd_internal.wasm',
  './room/geometry.json',
  ...Array.from({ length: 13 }, (_, i) => './room/' + i + '.jpg'),
  ...Array.from({ length: 13 }, (_, i) => './room/p' + i + '.jpg'),
]
self.addEventListener('install', (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(version)
      await cache.addAll(
        files.map((path) => new Request(new URL(path, self.registration.scope), { cache: 'reload' })),
      )
      await self.skipWaiting()
    })(),
  ),
)
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith(prefix) && key !== version) await caches.delete(key)
      await self.clients.claim()
    })(),
  ),
)
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.registration.scope)) return
  event.respondWith(
    (async () => {
      const cache = await caches.open(version)
      const hit = await cache.match(event.request, { ignoreSearch: true })
      if (hit) return hit
      return fetch(event.request)
    })(),
  )
})
