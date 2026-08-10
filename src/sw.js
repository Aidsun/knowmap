/**
 * KnowMap Service Worker
 * 缓存 App Shell + IndexedDB 数据离线使用
 */
const CACHE_NAME = 'knowmap-v1';
const BASE = '/knowmap/src';

const APP_SHELL = [
  `${BASE}/index.html`,
  `${BASE}/styles.css`,
  `${BASE}/main.js`,
  `${BASE}/data/schema.js`,
  `${BASE}/data/storage.js`,
  `${BASE}/logic/canvas-engine.js`,
  `${BASE}/logic/outline-system.js`,
  `${BASE}/logic/voice-system.js`,
  `${BASE}/logic/ai-engine.js`,
  `${BASE}/manifest.json`,
];

// 安装: 缓存 App Shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      return cache.addAll(APP_SHELL).catch(() => {
        // 部分资源失败不影响安装
      });
    })
  );
  self.skipWaiting();
});

// 激活: 清理旧缓存
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

// 拦截请求: 缓存优先，网络备选
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return;

  event.respondWith(
    caches.match(event.request).then(cached => {
      if (cached) return cached;
      return fetch(event.request).then(response => {
        if (event.request.mode === 'navigate' ||
            event.request.url.endsWith('.js') ||
            event.request.url.endsWith('.css')) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      }).catch(() => {
        if (event.request.mode === 'navigate') {
          return caches.match(`${BASE}/index.html`);
        }
      });
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') {
    self.skipWaiting();
  }
});
