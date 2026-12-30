const CACHE_NAME = 'shua-v1.3.0';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './sw.js',
  './src/core/quiz.js',
  './src/core/inflate.js',
  './src/core/zip.js',
  './src/core/docx.js',
  './src/core/pdf.js',
  './src/core/parser.js',
  './src/core/import.js',
  './src/core/modes.js',
  './src/native/android.js',
  './data/sample-bank.json',
  './data/question-bank-template.json',
  './assets/icon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => (key.startsWith('shua-') || key.startsWith('xiaoti-quiz-')) && key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

async function fetchAndCache(request, cacheKey = request) {
  const response = await fetch(request);
  if (response.ok) {
    try {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(cacheKey, response.clone());
    } catch {
      // 缓存空间不足不应阻止用户读取已经成功获取的网络响应。
    }
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    const network = fetchAndCache(request, './index.html');
    event.waitUntil(network.then(() => undefined).catch(() => undefined));
    event.respondWith(network.catch(() => caches.match('./index.html')));
    return;
  }

  // 缓存优先，同时后台更新；waitUntil 确保更新在 Service Worker 生命周期内完成。
  const network = fetchAndCache(request);
  event.waitUntil(network.then(() => undefined).catch(() => undefined));
  event.respondWith(caches.match(request).then((cached) => cached || network));
});
