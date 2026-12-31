/* LTX 资源库离线壳 Service Worker
 *
 * 缓存：页面外壳（/）与 xd_plus 静态资源（/xd_plus.js、/xd_plus.css）。
 * 不缓存：/api/*（评论/图片代理/同步）与 /data/*（数据由主程序的分片加载 +
 * IndexedDB 缓存负责，SW 不应插入一套旧版本的分片/清单）。
 *
 * 发布新版本时如有需要可改 VERSION；sw.js 内容变化本身也会触发浏览器重新安装。
 */
'use strict';

const VERSION = 'ltx-shell-2026-12-29-v7';
const SHELL = '/';
const ASSETS = ['/xd_plus.js?v=1', '/xd_plus.css?v=1'];
const ASSET_RE = /^\/xd_plus\.(?:js|css)$/;
const NAV_TIMEOUT_MS = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    const urls = [SHELL].concat(ASSETS);
    await Promise.all(urls.map(async (u) => {
      try { await cache.add(new Request(u, { cache: 'no-store' })); } catch (err) {}
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.indexOf('ltx-shell-') === 0 && k !== VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

function timeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

function cacheHtml(cache, request, response) {
  try {
    try { if (new URL(request.url).pathname === '/') cache.put(SHELL, response.clone()).catch(() => {}); } catch (err) {}
    if (request) cache.put(request, response.clone()).catch(() => {});
  } catch (err) {}
}

async function handleNavigation(request) {
  const cache = await caches.open(VERSION);
  const cached = (await cache.match(request, { ignoreSearch: true })) || (new URL(request.url).pathname === '/' ? await cache.match(SHELL) : undefined);
  let res = null;

  const net = fetch(request, { cache: 'no-store' }).then((r) => {
    if (r && r.ok && ((r.headers.get('content-type') || '').indexOf('text/html') >= 0)) {
      cacheHtml(cache, request, r);
    }
    return r;
  });

  try {
    res = cached ? await timeout(net, NAV_TIMEOUT_MS) : await net;
  } catch (err) {
    res = null;
  }
  if (res && res.ok) return res;
  if (cached) return cached;
  if (res) return res;
  return new Response(
    '<!doctype html><html lang="zh"><meta charset="utf-8"><title>暂时无法连接</title>' +
    '<body style="font:16px/1.8 system-ui;padding:32px"><h2>暂时无法连接</h2>' +
    '<p>现在没有网络，也还没有离线缓存。请联网后再打开一次这个页面。</p></body></html>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

async function handleAsset(request) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(request, { ignoreSearch: true });
  const net = fetch(request).then((r) => {
    if (r && r.ok) cache.put(request, r.clone()).catch(() => {});
    return r;
  }).catch(() => null);
  if (hit) return hit;
  const res = await net;
  if (res) return res;
  return new Response('/* offline: asset not cached */', { status: 504, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  let url;
  try { url = new URL(request.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/sw.js') return;
  if (url.pathname.indexOf('/api/') === 0 || url.pathname.indexOf('/data/') === 0) return;
  // 根路径现在是 200 → /v2 重写；必须交给网络，不能被旧首页离线壳冒充。
  if (url.pathname === '/' || url.pathname === '/index.html') return;
  // 预览页 /v2 必须实时取最新 HTML，不能被离线壳用 ignoreSearch 匹配到旧缓存。
  if (url.pathname === '/v2' || url.pathname === '/v2.html' || url.pathname === '/v2playlist' || url.pathname === '/v2playlist.html' || url.pathname === '/playlist') return;
  // 详情页 /movie/:code 是动态路由，必须每次走网络；否则旧版详情页/旧脚本会被离线壳缓存后反复命中。
  if (url.pathname === '/movie' || url.pathname.indexOf('/movie/') === 0) return;
  if (request.mode === 'navigate') { event.respondWith(handleNavigation(request)); return; }
  if (ASSET_RE.test(url.pathname)) { event.respondWith(handleAsset(request)); return; }
});
