// VoiceOfSign service worker. Must stay in the SAME folder as index.html (its scope = that folder).
const VERSION = 'vos-pwa-v1';                 // bump on every release
const SHELL_CACHE = `shell-${VERSION}`;

// Small critical files: if ONE of them is missing, install fails (so keep this list exact).
const SHELL = [
  './', './index.html', './styles.css', './app.js', './manifest.json',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-512-maskable.png',
];
// Big engine files: cached best-effort (a failure here must not break the install).
const VENDOR = [
  './vendor/transformers.min.js',
  './vendor/ort-wasm-simd-threaded.mjs',
  './vendor/ort-wasm-simd-threaded.wasm',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL_CACHE);
    await c.addAll(SHELL);
    await Promise.all(VENDOR.map((u) => c.add(u).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('shell-') && k !== SHELL_CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;          // Google STT, Hugging Face fallback: never touch
  if (url.pathname.includes('/models/')) return;       // model files: stored by Transformers.js in its own cache (avoid double storage)

  if (req.mode === 'navigate') {                       // opening the app
    e.respondWith(fetch(req).catch(() => caches.match('./index.html')));
    return;
  }
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(SHELL_CACHE).then((c) => c.put(req, copy)); }
      return res;
    }))
  );
});
