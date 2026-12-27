/* 小聊 Service Worker：PWA 外壳缓存 + Web Push 离线通知
 * 缓存策略（性能优化2）：
 * - 带 ?v= 版本号的静态（JS/CSS/图片，服务端 immutable 长缓存）：cache-first，
 *   命中直接用、零网络；版本号变更即新 URL，自然拿到新版。
 * - HTML（导航/页面）：network-first，拿到最新外壳，断网回退缓存。
 * - 其余同源 GET 静态：stale-while-revalidate，先给缓存后台更新。
 * 带宽排查：旧版缓存名停在 v1302、SHELL 预缓存 fix1247/fix1253 等已不在
 * 首屏的旧文件，且 ?v= 资源只进不出——每升一版旧 bundle 都留在 Cache
 * Storage 里累积。现缓存名与当前 ?v= 对齐（升版打包时须同步改这里的
 * 1343），SHELL 只留外壳必需件（大包走运行时 cache-first 填充，不在
 * install 时重复下载），activate 时清旧缓存名 + 本缓存内旧 ?v= 条目。 */
const CACHE = 'xiaochat-shell-v1344';
const SHELL = ['/', '/manifest.json', '/img/mascot/icon-naimiao.svg', '/img/mascot/icon-landou.svg'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('xiaochat-shell-') && k !== CACHE).map(k => caches.delete(k)));
    try {
      const cache = await caches.open(CACHE);
      const reqs = await cache.keys();
      await Promise.all(reqs.filter(r => {
        const v = new URL(r.url).searchParams.get('v');
        return v && v !== '1343';
      }).map(r => cache.delete(r)));
    } catch {}
    await self.clients.claim();
  })());
});
function putCache(request, response) {
  if (!response || response.status !== 200 || response.type !== 'basic') return;
  const copy = response.clone();
  caches.open(CACHE).then(c => c.put(request, copy)).catch(() => {});
}
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin
    || url.pathname.startsWith('/api/') || url.pathname.startsWith('/admin/api/')
    || url.pathname.startsWith('/socket.io/') || url.pathname.startsWith('/uploads/')) return;
  const isHtml = e.request.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/');
  if (url.searchParams.has('v') && !isHtml) {
    e.respondWith(
      caches.match(e.request).then(hit => hit || fetch(e.request).then(r => { putCache(e.request, r); return r; }))
    );
    return;
  }
  if (isHtml) {
    e.respondWith(
      fetch(e.request).then(r => { putCache(e.request, r); return r; })
        .catch(() => caches.match(e.request, { ignoreSearch: true }).then(hit => hit || caches.match('/')))
    );
    return;
  }
  e.respondWith(
    caches.match(e.request).then(hit => {
      const network = fetch(e.request).then(r => { putCache(e.request, r); return r; }).catch(() => hit);
      return hit || network;
    })
  );
});
self.addEventListener('push', e => {
  let data = { title: '小聊', body: '你有一条新消息' };
  try { data = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(data.title || '小聊', {
    body: data.body || '',
    icon: '/img/mascot/icon-naimiao.svg',
    badge: '/img/mascot/icon-naimiao.svg',
    data: { url: data.url || '/' },
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow(target);
  }));
});
