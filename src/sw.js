/**
 * KnowMap Service Worker
 * 缓存 App Shell + IndexedDB 数据离线使用
 */
const CACHE_NAME = 'knowmap-v1';
const APP_SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/main.js',
  '/data/schema.js',
  '/data/storage.js',
  '/logic/canvas-engine.js',
  '/logic/outline-system.js',
  '/logic/voice-system.js',
  '/logic/ai-engine.js',
  '/manifest.json',
];

// 安装: 缓存 App Shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      return cache.addAll(APP_SHELL.map(url => {
        // 确保路径正确
        return url.startsWith('/') ? url : '/' + url;
      })).catch(() => {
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
  // 跳过非 GET 和跨域请求
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return;

  event.respondWith(
    caches.match(event.request).then(cached => {
      if (cached) return cached;
      return fetch(event.request).then(response => {
        // 缓存新的导航和静态资源
        if (event.request.mode === 'navigate' ||
            event.request.url.endsWith('.js') ||
            event.request.url.endsWith('.css')) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      }).catch(() => {
        // 离线且无缓存时返回离线页面
        if (event.request.mode === 'navigate') {
          return caches.match('/index.html');
        }
      });
    })
  );
});

// 监听来自主线程的安装提示消息
self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') {
    self.skipWaiting();
  }
});
