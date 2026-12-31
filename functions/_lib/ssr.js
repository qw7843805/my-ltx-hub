/**
 * Server-side rendering templates that mirror ltxlib.dpdns.org's SSR pages
 * (home / actor / movie / playlist / SPA shell / 404).
 */

const THEME_SCRIPT = `<script>
(function () {
  try {
    var tm = localStorage.getItem('ltx.theme')
    var rt = tm === 'light' ? 'light' : tm === 'system' ? (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : 'dark'
    document.documentElement.dataset.theme = rt
    var tc = document.querySelector('meta[name="theme-color"]')
    if (tc) tc.content = rt === 'light' ? '#f5f6f8' : '#0f1013'
    var cs = document.querySelector('meta[name="color-scheme"]')
    if (cs) cs.content = rt
  } catch (e) {}
  try {
    var p = JSON.parse(localStorage.getItem('ltx.prefs') || '{}')
    if (p && p.coverMode === 'landscape') document.documentElement.dataset.cover = 'landscape'
    var hide = !!(p && (p.hideDownloaded || p.hideOwned || p.hideWanted))
    if (!hide) {
      var ba = JSON.parse(localStorage.getItem('ltx.blockedActors') || '[]')
      if (Array.isArray(ba) && ba.length) hide = true
    }
    if (!hide) {
      var dm = JSON.parse(localStorage.getItem('ltx.dismiss') || '[]')
      if (Array.isArray(dm) && dm.length) hide = true
    }
    if (!hide) {
      var st = JSON.parse(localStorage.getItem('ltx.sort') || 'null')
      if (st && st.field === 'recommend') hide = true
    }
    if (hide) document.documentElement.dataset.ssrCountsPending = '1'
  } catch (e) {}
  try {
    if (localStorage.getItem('ltx.sideCollapsed') === '1') document.documentElement.classList.add('side-collapsed')
  } catch (e) {}
})()
</script>`;

const LANG_SCRIPT = `<script>
(function () {
  var T = { 'zh-CN': ['资源库', '加载中…'], 'zh-TW': ['資源庫', '載入中…'],
    en: ['Library', 'Loading…'], ja: ['ライブラリ', '読み込み中…'], ko: ['라이브러리', '불러오는 중…'] }
  var l = null
  try { l = localStorage.getItem('ltx.lang') } catch (e) {}
  if (!T[l]) {
    l = 'en'
    var langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || '']
    for (var i = 0; i < langs.length; i++) {
      var s = String(langs[i]).toLowerCase()
      if (s.indexOf('zh') === 0) { l = /hant|-tw|-hk|-mo/.test(s) ? 'zh-TW' : 'zh-CN'; break }
      if (s.indexOf('ja') === 0) { l = 'ja'; break }
      if (s.indexOf('ko') === 0) { l = 'ko'; break }
      if (s.indexOf('en') === 0) { l = 'en'; break }
    }
  }
  document.documentElement.lang = l
  if (!document.documentElement.dataset.ssr) document.title = 'Jasna-LTX ' + T[l][0]
  var name = document.querySelector('.sk-name'), note = document.querySelector('.sk-note')
  if (name) name.textContent = T[l][0]
  if (note) note.textContent = T[l][1]
})()
</script>`;

const FAVICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0' stop-color='%23ff5c7a'/%3E%3Cstop offset='1' stop-color='%23ff8f6b'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='64' height='64' rx='15' fill='url%28%23g%29'/%3E%3Cpath d='M20 14h10v27h16v9H20z' fill='%23fff'/%3E%3C/svg%3E";

const CRITICAL_CSS =
  'html,body{color:#e8e8ec;background:#0f1013;margin:0}html[data-theme=light],html[data-theme=light] body{color:#181a20;background:#f5f6f8}.sr-only{clip:rect(0 0 0 0);white-space:nowrap;border:0;width:1px;height:1px;margin:-1px;padding:0;position:absolute;overflow:hidden}';

let cssCache = null;
let shellCache = null;

async function fetchAsset(env, request, path) {
  const origin = new URL(request.url).origin;
  if (env && env.ASSETS && typeof env.ASSETS.fetch === 'function') {
    const r = await env.ASSETS.fetch(new Request(origin + path));
    if (r && r.ok) return r.text();
  }
  const r = await fetch(origin + path, { cf: { cacheTtl: 300 } });
  if (!r.ok) throw new Error('asset ' + path + ' unavailable');
  return r.text();
}

export async function getSsrCss(env, request) {
  if (cssCache == null) cssCache = await fetchAsset(env, request, '/ssr/ssr.css');
  return cssCache;
}

export async function getShell(env, request, origin) {
  if (shellCache == null) shellCache = await fetchAsset(env, request, '/ssr/shell.html');
  return shellCache.split('__ORIGIN__').join(origin);
}

export function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function jsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function truncateChars(s, max) {
  const arr = [...String(s || '')];
  if (arr.length <= max) return arr.join('');
  return arr.slice(0, Math.max(1, max - 1)).join('').trimEnd() + '…';
}

function head(opts) {
  const {
    lang = 'zh-CN',
    ssrAttr,
    title,
    description,
    canonical,
    robots = 'index,follow,max-image-preview:large',
    ogType = 'website',
    ogImage,
    jsonLd,
    ssrCss,
  } = opts;
  const attrs = ssrAttr ? ` data-ssr="${esc(ssrAttr)}"` : '';
  return `<!doctype html>
<html lang="${esc(lang)}"${attrs}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="${esc(robots)}">
<meta name="rating" content="adult">
<meta name="referrer" content="strict-origin-when-cross-origin">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:type" content="${esc(ogType)}">
<meta property="og:site_name" content="Jasna-LTX">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:locale" content="zh_CN">
<meta property="og:locale:alternate" content="zh_TW">
<meta property="og:locale:alternate" content="en_US">
<meta property="og:locale:alternate" content="ja_JP">
<meta property="og:locale:alternate" content="ko_KR">
<meta property="og:image" content="${esc(ogImage)}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Jasna-LTX 资源库">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(ogImage)}">
<script type="application/ld+json">${jsonForScript(jsonLd)}</script>
<link rel="icon" type="image/svg+xml" href="${FAVICON}">
<meta name="theme-color" content="#0f1013">
<meta name="color-scheme" content="dark light">
<meta name="ltx-app" content="ltx-115">
<style>${CRITICAL_CSS}</style>
${THEME_SCRIPT}
  <script type="module" crossorigin src="/assets/index-CsqDEksL.js"></script>
  <link rel="modulepreload" crossorigin href="/assets/core-CAZ9oN9l.js">
  <link rel="stylesheet" crossorigin href="/assets/core-DQBHx4KA.css">
  <link rel="stylesheet" crossorigin href="/assets/index-BwrzRhJJ.css">
<style id="ltx-ssr-css">${ssrCss}</style>
</head>
<body>
<a class="hp-link" href="/api/export" rel="nofollow" tabindex="-1" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden">export</a>
`;
}

function tail(init) {
  return `<script type="application/json" id="__LTX_INIT__">${jsonForScript(init)}</script>
${LANG_SCRIPT}
</body>
</html>`;
}

function websiteLd(origin, extraGraph) {
  const graph = [
    {
      '@id': `${origin}/#website`,
      '@type': 'WebSite',
      alternateName: ['Jasna-LTX', 'LTX'],
      name: 'Jasna-LTX 资源库',
      potentialAction: {
        '@type': 'SearchAction',
        'query-input': 'required name=search_term_string',
        target: `${origin}/?q={search_term_string}`,
      },
      url: `${origin}/`,
    },
  ];
  if (extraGraph) graph.push(extraGraph);
  return { '@context': 'https://schema.org', '@graph': graph };
}

function movieTitleText(item) {
  return truncateChars(item.title_zh || item.title || '', 38);
}

function card(item, opts = {}) {
  const code = esc(item.code || '');
  const title = esc(item.title_zh || item.title || '');
  const cover = esc(item.cover || '');
  const alt = esc(`${item.code || ''} ${item.title_zh || item.title || ''}`);
  const eager = opts.eager
    ? ` loading="eager" decoding="async" fetchpriority="high"`
    : ` loading="lazy" decoding="async"`;
  const score =
    typeof item.score === 'number' && !Number.isNaN(item.score)
      ? `<span class="ssr-score">★ ${item.score.toFixed(2)}</span>`
      : '';
  const metaParts = [];
  if (Array.isArray(item.actors)) metaParts.push(...item.actors.slice(0, 2));
  if (item.date) metaParts.push(item.date);
  const meta = esc(metaParts.join(' · '));
  return `<a class="ssr-card" href="/movie/${encodeURIComponent(item.code || '')}"><div class="ssr-thumb"><img src="${cover}" alt="${alt}"${eager}><span class="ssr-code">${code}</span>${score}</div><div class="ssr-body"><h2 class="ssr-title">${title}</h2><div class="ssr-meta">${meta}</div><div class="ssr-acts" aria-hidden="true"><span class="ssr-act-ph"></span><span class="ssr-act-ph"></span></div></div></a>`;
}

function homeMarkup(catalog, firstPage, actor) {
  const actorRows = [];
  const sidebarActors = Array.isArray(firstPage.actorTotals)
    ? firstPage.actorTotals
    : catalog.actorTotals.slice(0, 48);
  actorRows.push(
    `<a class="ssr-actor-row sep${actor ? '' : ' on'}" href="/"><span class="ssr-ava ssr-ava-all">★</span><span class="ssr-actor-name">全部</span><span class="ssr-actor-cnt">${catalog.catalogTotal}</span></a>`
  );
  for (const [name, count] of sidebarActors) {
    const av = catalog.avatars[name];
    const img = av
      ? `<img class="ssr-ava" src="${esc(av)}" alt="" loading="lazy" decoding="async">`
      : `<span class="ssr-ava ssr-ava-all">${esc([...name][0] || '?')}</span>`;
    actorRows.push(
      `<a class="ssr-actor-row${actor === name ? ' on' : ''}" href="/?actor=${encodeURIComponent(name)}">${img}<span class="ssr-actor-name">${esc(name)}</span><span class="ssr-actor-cnt">${count}</span></a>`
    );
  }
  const sc = firstPage.statusCounts;
  const cards = firstPage.items
    .slice(0, 24)
    .map((it, i) => card(it, { eager: i < 6 }))
    .join('');
  return `<div class="ssr-app"><header class="ssr-head"><a class="ssr-brand" href="/"><span class="ssr-mark">Jasna-LTX</span><span class="ssr-brand-name">资源库</span></a><div class="ssr-search" aria-hidden="true"></div><div class="ssr-sort" aria-hidden="true"></div><a class="ssr-nav-pill push" href="/playlist">片单广场</a></header><div class="ssr-layout"><aside class="ssr-side" aria-label="热门女优"><div class="ssr-side-head"><div class="ssr-side-input" aria-hidden="true"></div></div><nav class="ssr-side-list">${actorRows.join('')}</nav></aside><main class="ssr-main"><div class="ssr-toolbar"><div class="ssr-segs"><span class="ssr-seg on">全部 ${sc.all}</span><span class="ssr-seg">已确认 ${sc.ok}</span><span class="ssr-seg">待确认 ${sc.pending}</span></div></div><div class="ssr-score-bar" aria-hidden="true"><div class="ssr-score-info"><span class="ssr-score-head"><span class="ssr-score-star">★</span><span>综合评分</span></span><span class="ssr-score-desc">优先展示近 24 小时入库高分 · 多维度算法评分排序</span></div><div class="ssr-score-wins"><span class="ssr-score-win on">今日</span><span class="ssr-score-win">本周</span><span class="ssr-score-win">本月</span></div></div><section class="ssr-grid">${cards}</section></main></div></div>`;
}

export async function renderHome({ origin, catalog, firstPage, actor, env, request }) {
  const ssrCss = await getSsrCss(env, request);
  const img = `${origin}/og-image.png`;
  if (actor) {
    const canonical = `${origin}/?actor=${encodeURIComponent(actor)}`;
    const codes = firstPage.items.slice(0, 6).map((x) => x.code).filter(Boolean);
    const title = `${actor} 作品合集 (${firstPage.total}部) - Jasna-LTX 资源库`;
    const description = `${actor} 在 Jasna-LTX 资源库收录 ${firstPage.total} 部作品${codes.length ? `，代表番号：${codes.join('、')}` : ''}，查看高清封面、评分、截图与完整片目。`;
    const ld = websiteLd(origin, {
      '@type': 'CollectionPage',
      name: title,
      description,
      url: canonical,
      isPartOf: { '@id': `${origin}/#website` },
      inLanguage: ['zh-CN', 'zh-TW', 'en', 'ja', 'ko'],
    });
    return (
      head({
        ssrAttr: 'actor',
        title,
        description,
        canonical,
        ogImage: firstPage.items[0]?.cover || img,
        jsonLd: ld,
        ssrCss,
      }) +
      `<div id="app">\n${homeMarkup(catalog, firstPage, actor)}</div>\n` +
      tail({ actor, firstPage, gated: false, mode: 'actor' })
    );
  }

  const canonical = `${origin}/`;
  const title = 'Jasna-LTX 资源库';
  const description = 'Jasna-LTX 资源库：按番号、标题、女优、片商与分类检索作品，查看封面、评分与截图。';
  const ld = websiteLd(origin, {
    '@type': 'CollectionPage',
    description,
    isPartOf: { '@id': `${origin}/#website` },
    name: title,
    numberOfItems: catalog.catalogTotal,
    url: canonical,
  });
  return (
    head({
      ssrAttr: 'home',
      title,
      description,
      canonical,
      ogImage: img,
      jsonLd: ld,
      ssrCss,
    }) +
    `<div id="app">\n${homeMarkup(catalog, firstPage, null)}</div>\n` +
    tail({ firstPage, gated: false, mode: 'home' })
  );
}

export async function renderMovie({ origin, catalog, item, related, env, request, code: requestedCode }) {
  const ssrCss = await getSsrCss(env, request);
  const code = item ? item.code : String(requestedCode || '').toUpperCase();
  const canonical = `${origin}/movie/${encodeURIComponent(code)}`;
  const titleText = item ? movieTitleText(item) : '';
  const displayTitle = item ? `${code} ${item.title_zh || item.title || ''}`.trim() : '';
  const ogImage = item && item.cover ? item.cover : `${origin}/og-image.png`;

  if (!item) {
    const title = `${code} - 未找到该作品 - Jasna-LTX 资源库`;
    const description = `${code} · 未找到该作品 - Jasna-LTX 资源库`;
    const ld = { '@context': 'https://schema.org', '@type': 'Movie', name: title, url: canonical };
    return {
      status: 404,
      html:
        head({
          ssrAttr: 'movie',
          title,
          description,
          canonical,
          robots: 'noindex,nofollow',
          ogType: 'website',
          ogImage,
          jsonLd: ld,
          ssrCss,
        }) +
        `<div id="app">\n<main class="ssr-shell"><header class="ssr-bar"><a class="ssr-bar-brand" href="/"><span class="ssr-mark">Jasna-LTX</span><span>资源库</span></a><nav class="ssr-nav"><a href="/">首页</a><a href="/playlist">片单广场</a></nav></header><nav class="ssr-crumb" aria-label="Breadcrumb"><a href="/">首页</a><span>/</span><span>${esc(code)}</span></nav><h1>未找到该作品 - Jasna-LTX 资源库</h1><p>${esc(code)}</p></main>\n</div>\n` +
        tail({
          code,
          firstPage: {
            items: [],
            total: 0,
            offset: 0,
            limit: 1,
            snapshot: catalog.snapshot,
            metadataIncluded: false,
            catalogTotal: catalog.catalogTotal,
            baseTotal: 0,
            hasPending: catalog.hasPending,
            detailsPending: catalog.globalCounts ? catalog.globalCounts.detailsPending : 0,
            statusCounts: { all: 0, ok: 0, pending: 0 },
            actorCounts: [],
            genreCounts: [],
            makerCounts: [],
            typeCounts: [],
            subCount: 0,
            soloCount: 0,
            t98Count: 0,
            actors: [],
            actorTotals: [],
            genreTotals: [],
            updated_at: catalog.updatedAt,
            nyaa: null,
            avatars: {},
            genres: {},
          },
          gated: false,
          mode: 'movie',
        }),
    };
  }

  const title = `${code} ${titleText} - Jasna-LTX 资源库`;
  const description = `${code} · Jasna-LTX 资源库 · ${item.title_zh || item.title || ''}`;
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'Movie',
    name: `${code} ${titleText} - Jasna-LTX 资源库`,
    url: canonical,
  };
  const firstActor = Array.isArray(item.actors) && item.actors[0] ? item.actors[0] : null;
  const chips = [];
  for (const g of (item.genres || []).slice(0, 4)) {
    const label = (catalog.genres[g] && catalog.genres[g][0]) || g;
    chips.push(`<a class="ssr-chip" href="/?genre=${encodeURIComponent(g)}">${esc(label)}</a>`);
  }
  const crumbActor = firstActor
    ? `<a href="/?actor=${encodeURIComponent(firstActor)}">${esc(firstActor)}</a><span>/</span>`
    : '';
  const relatedCards = related.slice(0, 6).map((it, i) => card(it, { eager: i < 3 })).join('');
  const markup = `<main class="ssr-shell"><header class="ssr-bar"><a class="ssr-bar-brand" href="/"><span class="ssr-mark">Jasna-LTX</span><span>资源库</span></a><nav class="ssr-nav"><a href="/">首页</a><a href="/playlist">片单广场</a></nav></header><nav class="ssr-crumb" aria-label="Breadcrumb"><a href="/">首页</a><span>/</span>${crumbActor}<span>${esc(code)}</span></nav><article class="ssr-detail"><div><img class="ssr-detail-cover" src="${esc(item.cover || '')}" alt="${esc(displayTitle)}" fetchpriority="high"></div><div><span class="ssr-chip">${esc(code)}</span><h1>${esc(displayTitle)}</h1><div class="ssr-chips">${chips.join('')}</div></div></article><h2 class="ssr-sec-h">相关作品</h2><section class="ssr-grid">${relatedCards}</section></main>`;

  // Build firstPage via catalog helper shape (metadata subset = item genres).
  const genres = {};
  for (const g of item.genres || []) if (catalog.genres[g]) genres[g] = catalog.genres[g];
  const firstPage = {
    items: [item],
    total: 1,
    offset: 0,
    limit: 1,
    snapshot: catalog.snapshot,
    metadataIncluded: false,
    catalogTotal: catalog.catalogTotal,
    baseTotal: 1,
    hasPending: catalog.hasPending,
    detailsPending: catalog.globalCounts.detailsPending,
    statusCounts: { all: 1, ok: item.pending ? 0 : 1, pending: item.pending ? 1 : 0 },
    actorCounts: [],
    genreCounts: [],
    makerCounts: [],
    typeCounts: [],
    subCount: item.subtitle ? 1 : 0,
    soloCount: (item.actors || []).length === 1 ? 1 : 0,
    t98Count:
      (item.linkType === 'ed2k' || /^ed2k:/i.test(String(item.link || ''))) &&
      /98T/i.test(String(item.link || ''))
        ? 1
        : 0,
    actors: [],
    actorTotals: [],
    genreTotals: [],
    updated_at: catalog.updatedAt,
    nyaa: null,
    avatars: {},
    genres,
  };

  return {
    status: 200,
    html:
      head({
        ssrAttr: 'movie',
        title,
        description,
        canonical,
        ogType: 'video.movie',
        ogImage,
        jsonLd: ld,
        ssrCss,
      }) +
      `<div id="app">\n${markup}</div>\n` +
      tail({ code, firstPage, gated: false, mode: 'movie' }),
  };
}

export async function renderPlaylist({ origin, env, request, listsPage, canonicalPath = '/playlist' }) {
  const ssrCss = await getSsrCss(env, request);
  const canonical = `${origin}${canonicalPath}`;
  const title = '片单广场 - Jasna-LTX 资源库';
  const description = '浏览 Jasna-LTX 热门公开片单与精选合集。';
  const ld = websiteLd(origin);
  const cards = (listsPage.items || [])
    .map((l) => {
      const desc = l.description ? `<p class="ssr-meta">${esc(l.description)}</p>` : '';
      const count = Number(l.itemCount ?? l.itemsCount ?? l.count ?? 0);
      const likes = Number(l.likes ?? l.likeCount ?? 0);
      return `<a class="ssr-list-card" href="/playlist?id=${encodeURIComponent(l.id)}"><h2 class="ssr-title">${esc(l.title)}</h2>${desc}<div class="ssr-meta">${count} · ♥ ${likes}</div></a>`;
    })
    .join('');
  const markup = `<main class="ssr-shell"><header class="ssr-bar"><a class="ssr-bar-brand" href="/"><span class="ssr-mark">Jasna-LTX</span><span>资源库</span></a><nav class="ssr-nav"><a href="/">首页</a><a href="/playlist">片单广场</a></nav></header><section class="ssr-list-grid">${cards}</section></main>`;
  return (
    head({
      ssrAttr: 'lists',
      title,
      description,
      canonical,
      ogImage: `${origin}/og-image.png`,
      jsonLd: ld,
      ssrCss,
    }) +
    `<div id="app">\n${markup}</div>\n` +
    tail({ gated: false, listsPage, mode: 'lists' })
  );
}

export function renderNotFound({ origin }) {
  const title = '找不到页面';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title}</title>
<meta name="robots" content="noindex">
<link rel="icon" type="image/svg+xml" href="${FAVICON}">
<meta name="theme-color" content="#0f1013">
<meta name="color-scheme" content="dark light">
<style>${CRITICAL_CSS}body{font:14px/1.6 -apple-system,BlinkMacSystemFont,system-ui,"PingFang SC","Microsoft YaHei",sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center}.nf{text-align:center;padding:24px}.nf h1{font-size:56px;margin:0;letter-spacing:.06em}.nf p{color:#8c8f9a;margin:8px 0 20px}.nf a{display:inline-block;padding:8px 18px;border:1px solid #2a2c34;border-radius:999px;color:inherit;text-decoration:none;background:#17181d}</style>
</head>
<body>
<div class="nf"><h1>404</h1><p>找不到页面</p><a href="/">返回首页</a></div>
</body>
</html>`;
}
