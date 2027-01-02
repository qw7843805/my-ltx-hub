/**
 * SSR / routing entry for Jasna-LTX.
 *
 * Mirrors the access routes of https://ltxlib.dpdns.org/:
 *   /                      -> SSR home (mode=home)
 *   /?actor=<name>         -> SSR actor page (mode=actor)
 *   /movie/<CODE>          -> SSR movie detail (mode=movie; 404 when missing)
 *   /playlist              -> SSR playlist square (mode=lists)
 *   /?q=...&genre=... etc. -> SPA shell (client fetches /api/items/query)
 *   /playlist?id=<id>      -> SPA shell
 */

import {
  loadCatalog,
  loadPublicLists,
  loadKvPublicLists,
  homeFirstPage,
  actorFirstPage,
  findItem,
  relatedItems,
} from './_lib/catalog.js';
import {
  renderHome,
  renderMovie,
  renderPlaylist,
  renderNotFound,
  getShell,
} from './_lib/ssr.js';

// 成功 SSR 页面尽量交给 CDN 边缘缓存，减少回源到 Worker 吃 CPU。
const HTML_CACHE = 'public, max-age=300, s-maxage=600, stale-while-revalidate=1200';
// 404 页面短缓存，避免新番号在边缘长时间被判为不存在。
const NOTFOUND_CACHE = 'public, max-age=30, s-maxage=60, stale-while-revalidate=120';

function htmlResponse(body, status = 200, method = 'GET', cache = HTML_CACHE) {
  return new Response(method === 'HEAD' ? null : body, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
  });
}

function xmlEsc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function renderSitemap(origin, catalog) {
  const o = xmlEsc(origin);
  const today = new Date().toISOString().slice(0, 10);
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];
  out.push(`<url><loc>${o}/</loc><lastmod>${today}</lastmod><changefreq>hourly</changefreq><priority>1.0</priority></url>`);
  out.push(`<url><loc>${o}/playlist</loc><changefreq>daily</changefreq><priority>0.8</priority></url>`);
  const actors = new Map();
  for (const p of catalog.prepared) {
    for (const a of p.actors) {
      const cur = actors.get(a);
      if (!cur) actors.set(a, { n: 1, last: p.date || '' });
      else {
        cur.n++;
        if (p.date && p.date > cur.last) cur.last = p.date;
      }
    }
  }
  const actorList = [...actors.entries()].sort((a, b) => b[1].n - a[1].n || String(a[0]).localeCompare(String(b[0])));
  for (const [name, info] of actorList) {
    const lm = info.last ? `<lastmod>${xmlEsc(info.last)}</lastmod>` : '';
    out.push(`<url><loc>${o}/?actor=${xmlEsc(encodeURIComponent(name))}</loc>${lm}<changefreq>weekly</changefreq><priority>0.8</priority></url>`);
  }
  const movies = catalog.prepared
    .filter((p) => p.code)
    .slice()
    .sort((a, b) => String(a.code).localeCompare(String(b.code)));
  for (const p of movies) {
    const lm = p.date ? `<lastmod>${xmlEsc(p.date)}</lastmod>` : '';
    out.push(`<url><loc>${o}/movie/${xmlEsc(encodeURIComponent(p.code))}</loc>${lm}<priority>0.7</priority></url>`);
  }
  out.push('</urlset>');
  return out.join('\n') + '\n';
}

const SSR_ONLY_QUERY_KEYS = [
  'q',
  'status',
  'type',
  'genre',
  'maker',
  'sub',
  'solo',
  'downloaded',
  'dateFrom',
  'dateTo',
  'want',
  'similar',
  'list',
  'favs',
  'trend',
  'window',
  'trendWindow',
  'scoreWindow',
  'sort',
  'id',
];

const PUBLIC_DATA_FILES = new Set([
  '/data/movies-manifest.json',
  '/data/code-index.json',
  '/data/dmm-cover-map.json',
  '/data/jb-cover-map.json',
]);

function isPublicDataPath(path) {
  return PUBLIC_DATA_FILES.has(path) || /^\/data\/chunks\/\d{3}\.json$/.test(path);
}

function dataNotFound() {
  return new Response('not found', {
    status: 404,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const method = request.method;
  if (method !== 'GET' && method !== 'HEAD') {
    return next();
  }

  const url = new URL(request.url);
  let path = url.pathname;
  const origin = url.origin;

  // Normalise trailing slash (except root).
  if (path.length > 1) path = path.replace(/\/+$/, '');

  // Raw catalogue files contain real download links.  Keep the old paths for
  // the translated fallback but only expose the sanitized metadata that it
  // actually needs; every download URL must be obtained via the claim API.
  if (path === '/data' || path.startsWith('/data/')) {
    if (!isPublicDataPath(path)) return dataNotFound();
    let r = null;
    try {
      r =
        env && env.ASSETS && typeof env.ASSETS.fetch === 'function'
          ? await env.ASSETS.fetch(new Request(origin + path))
          : await fetch(origin + path);
    } catch (_) {}
    if (!r || !r.ok) return dataNotFound();
    const headers = new Headers(r.headers);
    headers.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
    headers.set('X-Content-Type-Options', 'nosniff');
    if (method === 'HEAD') {
      headers.delete('Content-Length');
      return new Response(null, { status: r.status, headers });
    }
    return new Response(r.body, { status: r.status, headers });
  }

  // The original serves the bare SPA shell (no SSR payload) for /index.html.
  if (path === '/index.html' || path === '/index.htm') {
    return htmlResponse(await getShell(env, request, origin), 200, method);
  }

  // ---- SEO: robots.txt + sitemap.xml (same URLs as the original) ----
  if (path === '/robots.txt') {
    let body = '';
    try {
      const r =
        env && env.ASSETS && typeof env.ASSETS.fetch === 'function'
          ? await env.ASSETS.fetch(new Request(origin + '/robots.txt'))
          : await fetch(origin + '/robots.txt');
      if (r && r.ok) body = await r.text();
    } catch (_) {}
    if (!body) body = `User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ${origin}/sitemap.xml\n`;
    body = body.replace(/Sitemap:\s*https?:\/\/[^\s]+/g, `Sitemap: ${origin}/sitemap.xml`);
    return new Response(method === 'HEAD' ? null : body, {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
    });
  }
  if (path === '/sitemap.xml') {
    const catalog = await loadCatalog(env, request);
    const xml = renderSitemap(origin, catalog);
    return new Response(method === 'HEAD' ? null : xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=300, s-maxage=600',
      },
    });
  }

  // ---- /playlist ----
  if (path === '/playlist') {
    const hasId = url.searchParams.has('id') || url.searchParams.has('list');
    if (hasId) {
      const shell = await getShell(env, request, origin);
      return htmlResponse(shell, 200, method);
    }
    let publicLists = [];
    try {
      publicLists = await loadPublicLists(env, request);
      const kvLists = await loadKvPublicLists(env);
      if (kvLists.length) publicLists = publicLists.concat(kvLists);
    } catch (_) {}
    publicLists.sort((a, b) => Number(b.likes || 0) - Number(a.likes || 0));
    const html = await renderPlaylist({
      origin,
      env,
      request,
      listsPage: {
        items: publicLists,
        total: publicLists.length,
        hasMore: false,
      },
      canonicalPath: '/playlist',
    });
    return htmlResponse(html, 200, method);
  }

  // ---- /movie/<CODE> ----
  const movieMatch = /^\/movie\/([^/]+)$/i.exec(path);
  if (movieMatch) {
    let code = movieMatch[1];
    try {
      code = decodeURIComponent(code);
    } catch (_) {}
    code = code.trim().toUpperCase();
    if (!/^[0-9A-Z][0-9A-Z._-]{0,63}$/.test(code)) {
      return htmlResponse(renderNotFound({ origin }), 404, method, NOTFOUND_CACHE);
    }
    const catalog = await loadCatalog(env, request);
    const found = findItem(catalog, code);
    const res = await renderMovie({
      origin,
      catalog,
      item: found ? found.item : null,
      code,
      related: found ? relatedItems(catalog, code, 6) : [],
      env,
      request,
    });
    return htmlResponse(res.html, res.status, method, res.status === 200 ? HTML_CACHE : NOTFOUND_CACHE);
  }

  // ---- / ----
  if (path === '/') {
    const params = url.searchParams;
    const hasSsrBreakingParam = SSR_ONLY_QUERY_KEYS.some((k) => params.has(k));
    const actor = params.get('actor');
    const onlyActor = actor && [...params.keys()].every((k) => k === 'actor');

    if (hasSsrBreakingParam || (actor && !onlyActor) || (!actor && [...params.keys()].length > 0)) {
      const shell = await getShell(env, request, origin);
      return htmlResponse(shell, 200, method);
    }

    const catalog = await loadCatalog(env, request);
    if (actor) {
      const firstPage = actorFirstPage(catalog, actor);
      const html = await renderHome({ origin, catalog, firstPage, actor, env, request });
      return htmlResponse(html, 200, method);
    }
    const firstPage = homeFirstPage(catalog);
    const html = await renderHome({ origin, catalog, firstPage, actor: null, env, request });
    return htmlResponse(html, 200, method);
  }

  // Unknown path handled by Pages static assets / 404.
  return next();
}
