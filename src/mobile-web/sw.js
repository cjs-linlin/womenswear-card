const CACHE = 'card-mobile-public-shell-v6';
const LUCIDE = ['copy','chevron-left','chevron-right','chevron-down','shirt','layers','phone','plus','x','pencil','trash-2','image','eye','ellipsis','search','check','archive','scissors','factory','handshake','boxes','truck','package','ruler','gem','warehouse','shopping-bag','palette','pen-tool','swatch-book','tags','pencil-ruler','badge-check','heart','sparkles','sliders-horizontal','send','grip-vertical','house','id-card','qr-code','map-pin','user','lock'];
const SHELL = ['/m/', '/m/index.html', '/m/styles.css', '/m/card-poster.js', '/m/app.js', '/m/mobile-api.js', '/m/upload-queue.js', '/m/visitor-preview.js', '/m/visitor-preview.css', '/m/assets/lock.svg', '/m/manifest.webmanifest', '/m/icons/icon-192.png', '/m/icons/icon-512.png', '/admin/ui-kit/ui-kit.css', '/admin/ui-kit/tokens.css', '/admin/ui-kit/components.css', '/admin/ui-kit/loaders.css', '/admin/media-policy.js', '/admin/qr-code.js', ...LUCIDE.map(name => '/admin/assets/lucide/' + name + '.svg')];
SHELL.push('/admin/ui-kit/assets/fonts/Inter-latin-1.woff2');
const ALLOWED = new Set(SHELL);
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('card-mobile-public-shell-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim())));
self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.search || !ALLOWED.has(url.pathname)) return;
  // Explicit public files only: no API, private media, credentials or write replay.
  event.respondWith(fetch(request).then(response => { if (response.ok && response.type === 'basic') { const copy = response.clone(); caches.open(CACHE).then(cache => cache.put(request, copy)); } return response; }).catch(() => caches.match(url.pathname).then(cached => cached || Response.error())));
});
